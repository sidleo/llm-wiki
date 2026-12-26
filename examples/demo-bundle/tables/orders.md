---
type: Table
title: orders
description: One row per completed customer order across all channels.
resource: https://console.cloud.google.com/bigquery?p=acme&d=sales&t=orders
tags: [sales, orders, revenue]
status: stable
generated: { by: agent:llm-wiki/0.1.0, at: 2026-09-01T00:00:00Z }
---

# Schema

| Column | Type | Description |
|--------|------|-------------|
| `order_id` | STRING | Globally unique order identifier. |
| `customer_id` | STRING | Foreign key into [customers](/tables/customers.md). |
| `total_usd` | NUMERIC | Order total in US dollars. |
| `placed_at` | TIMESTAMP | When the customer submitted the order. |

# Joins

Joined with [customers](/tables/customers.md) on `customer_id`. One order has many [line_items](/tables/line_items.md); join carefully — see [join inflation](/pitfalls/join-inflation.md).

# Computation

Revenue is computed from this table by the [revenue computation](/computations/revenue.md).

# Gotchas

- Partitioned by `placed_at`; consider scan cost when querying across partitions.
- Joining to [customers](/tables/customers.md) when a customer has multiple historical addresses can duplicate orders — see [join inflation](/pitfalls/join-inflation.md).
