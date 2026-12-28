---
title: Webhook processing flow with decision
steps: true
---
Draw a webhook processing flowchart from a start dot to an end dot. Main vertical flow: start ('POST /hook') -> 'Verify HMAC' (box) -> 'Valid?' (decision) -> 'Enqueue Job' (box, label 'yes') -> 'Return 202' (box) -> end. On the 'no' branch to the right of the decision: 'Log Rejected' (box, warning) -> 'Return 401' (box) -> end. Also add 4 steps: (1) webhook arrives and signature is verified, (2) decision check, (3) valid webhook is enqueued and returns 202, (4) invalid webhook is logged and returns 401.
