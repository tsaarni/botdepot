---
calls: cut|connect tone
---
Explain how a database cluster recovers when its primary fails. Two applications write to the primary, which copies its changes to two replicas. The primary dies, its heartbeats stop, the replicas notice, one of them becomes the new primary, the applications connect to it, and the old primary comes back as a replica.
