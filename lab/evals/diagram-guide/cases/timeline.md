---
title: Lock contention timeline
steps: true
---
Draw a concurrency timeline in ms with 4 lanes: Worker 1, Worker 2, Worker 3, and mutex (with lock icon). Spans: Worker 1 runs 'critical section' 0-3 then 'write response' 3-6; Worker 2 runs 'parse' 0-1, 'wait mutex' (waiting) 1-3, 'critical section' 3-5; Worker 3 runs 'wait mutex' (waiting) 2-5, 'critical section' 5-7; mutex shows 'held by W1' 0-3, 'held by W2' 3-5, 'held by W3' 5-7. Add unlock/wake flows from Worker 1 at 3 to Worker 2 at 3 ('unlock'), and from Worker 2 at 5 to Worker 3 at 5 ('unlock'). Also add 3 steps: (1) Worker 2 blocks while Worker 1 holds the mutex, (2) Worker 1 unlocks and wakes Worker 2, (3) Worker 3 waits behind both.
