---
type: Pitfall
title: stat_flag mismatch duplicates rows
description: Different status-flag filters on the two sides of a join can duplicate rows.
tags: [stat_flag, join, data-quality]
status: stable
generated: { by: agent:llm-wiki/0.1.0, at: 2026-09-01T00:00:00Z }
---

# Pitfall

When joining [orders](/tables/orders.md) with another table that carries a `stat_flag`, both sides must apply the same flag filter. If one side includes cancelled or returned rows and the other excludes them, one order can match several rows and totals are inflated.

# Correct approach

Check that both sides filter `stat_flag` the same way before joining, or aggregate each side first and then join (reduce before join). See [revenue](/computations/revenue.md).
