---
name: demo.users_daily
type: 事实表（销售汇总日）
purpose: 销售结算日汇总表，按天聚合销售流水，日常销售查询首选
exec: yh_bigdata
engines: impala, hive
tags: 销售, 汇总, 日报
related: demo.users_monthly
---
## demo.users_daily

| 字段 | 类型 | 说明 |
|------|------|------|
| shop_id | string | 门店 |
| login_count | decimal | 活跃用户 |
