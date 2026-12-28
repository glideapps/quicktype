const std = @import("std");
const TopLevel = @import("TopLevel.zig").TopLevel;

pub fn main(init: std.process.Init) !void {
    const allocator = init.arena.allocator();
    const args = try init.minimal.args.toSlice(allocator);
    const json = try std.Io.Dir.cwd().readFileAlloc(init.io, args[1], allocator, .unlimited);

    const parsed = try std.json.parseFromSlice(TopLevel, allocator, json, .{ .ignore_unknown_fields = true });
    defer parsed.deinit();

    var buffer: [4096]u8 = undefined;
    var stdout = std.Io.File.stdout().writer(init.io, &buffer);
    try std.json.Stringify.value(parsed.value, .{}, &stdout.interface);
    try stdout.interface.flush();
}
