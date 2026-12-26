---
type: Pitfall
title: One-to-many join inflates sales
description: Joining orders to line items before summing order totals multiplies the result.
tags: [join, inflation, sales]
status: stable
generated: { by: agent:llm-wiki/0.1.0, at: 2026-09-01T00:00:00Z }
---

# Pitfall

[orders](/tables/orders.md) and [line_items](/tables/line_items.md) have a 1:N relationship. Joining line items directly onto order-level rows and then running `sum(total_usd)` counts each order total once per line item, inflating the result N times.

# Correct approach

- For order-level revenue: aggregate [orders](/tables/orders.md) on its own, or sum the line-level `amount_usd` after the join.
- For line-level details: aggregate order totals per `order_id` first, then join the line items.

See [revenue](/computations/revenue.md): the amount comes from line-level `amount_usd`.
