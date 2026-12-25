"""Round-trips a JSON file through the binary encoding of quicktype.proto.

Protobuf's own JSON format represents some things differently than the original
JSON, such as unions, so this converts between JSON and messages by itself. It
relies on the comments and the `json_name`s that quicktype generates.
"""

import json
import re
import sys
from datetime import datetime, timezone

from google.protobuf import (
    descriptor_pb2,
    descriptor_pool,
    json_format,
    message_factory,
    struct_pb2,
    timestamp_pb2,
)
from google.protobuf.descriptor import FieldDescriptor

DATE_TIME = re.compile(
    r"\d{4}-\d\d-\d\d[Tt ]\d\d:\d\d(:\d\d(\.\d+)?)?\s*([Zz]|[+-]\d\d(:?\d\d)?)?"
)


class Mismatch(Exception):
    pass


def check(condition, *details):
    if not condition:
        raise Mismatch(*details)


class Converter:
    def __init__(self, descriptor_set):
        self.pool = descriptor_pool.DescriptorPool()
        # Full names of the messages that quicktype added to wrap something
        self.wrappers = set()
        # From the full name of an enum to its JSON values and their numbers
        self.enums = {}
        # JSON names that aren't valid as a `json_name`, by the field's full name
        self.json_names = {}
        for file in descriptor_set.file:
            self.pool.Add(file)
        self.file = descriptor_set.file[-1]

        prefix = self.file.package + "."
        for location in self.file.source_code_info.location:
            path = location.path
            if len(path) == 2 and path[0] == 4:
                if re.search(r"^ Wraps a ", location.leading_comments, re.M):
                    self.wrappers.add(prefix + self.file.message_type[path[1]].name)
            elif len(path) == 4 and path[0] == 4 and path[2] == 2:
                if location.trailing_comments:
                    message = self.file.message_type[path[1]]
                    name = f"{prefix}{message.name}.{message.field[path[3]].name}"
                    self.json_names[name] = json.loads(location.trailing_comments)
            elif len(path) == 4 and path[0] == 5 and path[2] == 2:
                enum = self.file.enum_type[path[1]]
                value = enum.value[path[3]]
                if value.number != 0:
                    values = self.enums.setdefault(prefix + enum.name, {})
                    values[json.loads(location.trailing_comments)] = value.number

    def round_trip(self, value):
        name = self.file.package + ".TopLevel"
        if name in self.enums:
            # An enum isn't a message, so there is nothing to encode.
            return self.decode_enum(name, self.encode_enum(name, value))

        descriptor = self.pool.FindMessageTypeByName(name)
        encoded = self.encode_message(descriptor, value).SerializeToString()
        message = message_factory.GetMessageClass(descriptor)()
        message.ParseFromString(encoded)
        return self.decode_message(message, value)

    def json_name(self, field):
        return self.json_names.get(field.full_name, field.json_name)

    # JSON to messages

    def encode_message(self, descriptor, value):
        name = descriptor.full_name
        message = message_factory.GetMessageClass(descriptor)()

        if name == "google.protobuf.Value":
            return json_format.ParseDict(value, message)
        if name == "google.protobuf.Timestamp":
            message.FromDatetime(parse_date_time(value))
            return message

        if is_union(descriptor):
            if value is not None:
                self.encode_union(message, value)
        elif name in self.wrappers:
            self.encode_field(message, descriptor.fields[0], value)
        else:
            check(isinstance(value, dict), "not an object", name, value)
            fields = {self.json_name(field): field for field in descriptor.fields}
            for key in value:
                check(key in fields, "unknown property", name, key)
            for key, field in fields.items():
                if key in value:
                    self.encode_field(message, field, value[key])
                else:
                    check(field.is_repeated or field.has_presence, "missing", name, key)
        return message

    def encode_union(self, message, value):
        fields = message.DESCRIPTOR.oneofs_by_name["value"].fields
        # An integer is also a valid double, but not the other way around.
        for field in sorted(fields, key=lambda f: f.type == FieldDescriptor.TYPE_DOUBLE):
            try:
                self.encode_field(message, field, value)
                return
            except Mismatch:
                message.ClearField(field.name)
        raise Mismatch("no union member matches", message.DESCRIPTOR.full_name, value)

    def encode_field(self, message, field, value):
        if is_map(field):
            if value is None:
                return
            check(isinstance(value, dict), "not a map", field.full_name, value)
            entries = getattr(message, field.name)
            value_field = field.message_type.fields_by_name["value"]
            for key, item in value.items():
                encoded = self.encode_value(value_field, item)
                if value_field.message_type is not None:
                    entries[key].CopyFrom(encoded)
                else:
                    entries[key] = encoded
        elif field.is_repeated:
            if value is None:
                return
            check(isinstance(value, list), "not a list", field.full_name, value)
            items = getattr(message, field.name)
            for item in value:
                items.append(self.encode_value(field, item))
        elif field.message_type is not None:
            type_name = field.message_type.full_name
            if value is not None or type_name == "google.protobuf.Value":
                encoded = self.encode_message(field.message_type, value)
                getattr(message, field.name).CopyFrom(encoded)
                getattr(message, field.name).SetInParent()
        elif value is not None or not field.has_presence:
            setattr(message, field.name, self.encode_value(field, value))

    def encode_value(self, field, value):
        if field.message_type is not None:
            return self.encode_message(field.message_type, value)
        if field.enum_type is not None:
            return self.encode_enum(field.enum_type.full_name, value)

        types = {
            FieldDescriptor.TYPE_BOOL: bool,
            FieldDescriptor.TYPE_INT64: int,
            FieldDescriptor.TYPE_DOUBLE: (int, float),
            FieldDescriptor.TYPE_STRING: str,
        }
        is_valid = isinstance(value, types[field.type])
        if isinstance(value, bool):
            is_valid = field.type == FieldDescriptor.TYPE_BOOL
        check(is_valid, "wrong type", field.full_name, value)
        return value

    def encode_enum(self, name, value):
        values = self.enums[name]
        check(isinstance(value, str) and value in values, "not a case", name, value)
        return values[value]

    # Messages to JSON. `original` is the JSON that we encoded, which we only
    # use for the one thing that Protobuf doesn't preserve: whether an empty list
    # or map was empty, `null` or absent.

    def decode_message(self, message, original):
        descriptor = message.DESCRIPTOR
        name = descriptor.full_name

        if name == "google.protobuf.Value":
            return json_format.MessageToDict(message)
        if name == "google.protobuf.Timestamp":
            return message.ToJsonString()

        if is_union(descriptor):
            member = message.WhichOneof("value")
            if member is None:
                return None
            return self.decode_field(message, descriptor.fields_by_name[member], original)
        if name in self.wrappers:
            return self.decode_field(message, descriptor.fields[0], original)

        result = {}
        original = original if isinstance(original, dict) else {}
        for field in descriptor.fields:
            key = self.json_name(field)
            if field.is_repeated:
                if len(getattr(message, field.name)) == 0 and key not in original:
                    continue
            elif field.has_presence and not message.HasField(field.name):
                continue
            result[key] = self.decode_field(message, field, original.get(key))
        return result

    def decode_field(self, message, field, original):
        value = getattr(message, field.name)
        if is_map(field):
            if len(value) == 0 and original is None:
                return None
            originals = original if isinstance(original, dict) else {}
            value_field = field.message_type.fields_by_name["value"]
            return {
                key: self.decode_value(value_field, value[key], originals.get(key))
                for key in value
            }
        if field.is_repeated:
            if len(value) == 0 and original is None:
                return None
            originals = original if isinstance(original, list) else []
            originals = originals + [None] * (len(value) - len(originals))
            return [
                self.decode_value(field, item, item_original)
                for item, item_original in zip(value, originals)
            ]
        if field.has_presence and not message.HasField(field.name):
            return None
        return self.decode_value(field, value, original)

    def decode_value(self, field, value, original):
        if field.message_type is not None:
            return self.decode_message(value, original)
        if field.enum_type is not None:
            return self.decode_enum(field.enum_type.full_name, value)
        return value

    def decode_enum(self, name, number):
        for value, n in self.enums[name].items():
            if n == number:
                return value
        raise Mismatch("unspecified enum value", name)


def is_map(field):
    message_type = field.message_type
    return message_type is not None and message_type.GetOptions().map_entry


def is_union(descriptor):
    # Fields of other messages are only in the oneofs that protoc makes for
    # `optional`, which start with an underscore.
    return "value" in descriptor.oneofs_by_name


def parse_date_time(value):
    check(isinstance(value, str) and DATE_TIME.fullmatch(value), "not a date-time", value)
    text = re.sub(r"\s+(?=[Zz+-]|$)", "", value).upper()
    text = re.sub(r"\.(\d+)", lambda m: "." + m[1][:6].ljust(6, "0"), text)
    text = re.sub(r"([+-]\d\d)$", r"\1:00", text.replace("Z", "+00:00"))
    text = re.sub(r"([+-]\d\d)(\d\d)$", r"\1:\2", text)
    try:
        result = datetime.fromisoformat(text)
    except ValueError as e:
        raise Mismatch("not a date-time", value) from e
    return result if result.tzinfo else result.replace(tzinfo=timezone.utc)


def main():
    descriptor_set = descriptor_pb2.FileDescriptorSet()
    with open("quicktype.pb", "rb") as f:
        descriptor_set.ParseFromString(f.read())
    with open(sys.argv[1], encoding="utf-8") as f:
        value = json.load(f)
    sys.setrecursionlimit(10000)
    print(json.dumps(Converter(descriptor_set).round_trip(value)))


main()
