---
title: Order payment state machine
steps: false
---
Draw a state machine for an order payment lifecycle with five states arranged cleanly: Draft, Pending, Paid (accent), Shipped, and Refunded (warning). Transitions: Draft -> Pending ('submit'), Pending -> Paid ('capture'), Paid -> Pending ('re-authorize') as an opposite return transition that does not overlap capture, Pending -> Pending ('retry') as a self-loop, Paid -> Shipped ('dispatch'), Paid -> Refunded ('refund'), and Shipped -> Refunded ('return', dashed). Keep all state boxes the same size.
