import quicktype
import datetime
import json
import sys
import io

f = io.open(sys.argv[1], mode="r", encoding="utf-8")
input_obj = json.load(f)

# With nice-property-names off, the functions have other names.
if hasattr(quicktype, "TopLevelfromdict"):
    from_dict, to_dict = quicktype.TopLevelfromdict, quicktype.TopLeveltodict
else:
    from_dict, to_dict = quicktype.top_level_from_dict, quicktype.top_level_to_dict

obj = from_dict(input_obj)

if isinstance(input_obj, dict) and {"date", "time", "date-time"} <= input_obj.keys():
    assert type(obj.date) is datetime.date
    assert type(obj.time) is datetime.time
    assert type(obj.date_time) is datetime.datetime

print(json.dumps(to_dict(obj)))
