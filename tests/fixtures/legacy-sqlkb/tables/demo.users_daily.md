---
name: demo.users_daily
type: 事实表（用户活跃日汇总）
purpose: 按天汇总的用户活跃表，供日活/月活查询使用
exec: demo_cli
engines: sqlite, duckdb
tags: 用户, 活跃, 日报
related: demo.users_monthly
---
## demo.users_daily

| 字段 | 类型 | 说明 |
|------|------|------|
| user_id | string | 用户标识 |
| login_count | integer | 登录次数 |
