---
calls: option send
---
Compare two ways for a cache to handle a write, and let the reader switch between them. Write-through stores the value in the cache and in the database before it answers. Write-back answers as soon as the cache has the value, and writes the database later. In both, the cache loses power right after the answer. Show which one loses the value.
