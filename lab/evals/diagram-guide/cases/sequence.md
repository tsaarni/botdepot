---
title: Batch worker sequence with alt and loop
steps: true
---
Draw a sequence diagram with 4 participants: Client (actor), API (box), Queue (queue), and Worker (box). Flow: Client calls API ('POST /jobs'), API sends async to Queue ('enqueue'), API replies to Client ('202 Accepted'). Then a 'loop' fragment titled 'until empty': Worker calls Queue ('poll'), Queue replies to Worker ('job'). Inside the loop, an 'alt' fragment with two branches: 'valid' where Worker self-calls ('process') and adds a note over Worker ('Marks job done'), and 'invalid' where Worker sends async to Queue ('dead-letter'). Number the messages. Also add 3 steps: (1) client submits job and gets 202, (2) worker polls in the loop, (3) alt branch handling valid vs invalid jobs.
