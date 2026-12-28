---
title: 32-bit TCP packet header
steps: false
---
Draw a 32-bit-wide TCP header bit-field diagram titled 'TCP header' with top bit ruler every 8 bits (0, 8, 16, 24) and left byte-offset ruler stepping by 4 (0, 4, 8, ...). Fields in order: Source port (16), Destination port (16), Sequence number (32), Acknowledgment number (32), Off (4), Rsv (4), Flags (8, pinned with badge 1 and category 'Changed'), Window (16), Checksum (16), Urgent pointer (16), Options (32). Below the header, place two notes side by side: '1  CWR and ECE signal congestion' and 'Up to 40 bytes', with an arrow from the second note to the Options field.
