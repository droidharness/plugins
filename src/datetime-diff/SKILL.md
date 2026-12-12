
# 时间差

`from` / `to` 支持 ISO 8601（`2026-01-02T03:04:05+08:00`）或毫秒时间戳字符串；
省略 `to` 用设备当前时间。返回 `{ from, to, milliseconds, days, hours, minutes,
seconds, direction }`。
