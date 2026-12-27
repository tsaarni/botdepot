---
title: 5xx incident triage decision tree
steps: false
---
Draw a top-down decision tree for 5xx error triage. Root is a decision 'Status 5xx?'. Branch 'yes' goes to decision 'Upstream up?'; its 'yes' branch goes to box 'Check proxy', and its 'no' branch goes to decision 'OOM killed?', whose 'yes' branch goes to box 'Raise memory' (warning) and 'no' branch goes to box 'Restart pod' (warning). The root's 'no' branch (dashed) goes to box 'Check client'.
