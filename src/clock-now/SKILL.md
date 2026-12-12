
# 设备时间

返回 `{ now, kernel, echo }`：`now` 是设备时钟的 ISO 时间，`kernel` 取自
`host.call('device_info')`，`echo` 原样回显入参 `text`。
