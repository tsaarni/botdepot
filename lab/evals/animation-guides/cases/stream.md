---
calls: flow rest
---
Explain how a load balancer takes a server out of service. Requests stream all the time from the balancer to three servers. One server is about to be updated: new requests stop going to it while the others get more, it finishes what it has, restarts, passes a health check, and gets its share of the stream again.
