---
title: Foreign-key database tables
steps: false
---
Draw three monospace database tables side by side (top-aligned) with column header 'column | type | key': (1) 'organizations' with rows 'id | uuid | PK' and 'name | text'; (2) 'users' with rows 'id | uuid | PK', 'org_id | uuid | FK' (accent), and 'email | text'; (3) 'memberships' (category 'New') with rows 'user_id | uuid | FK', 'org_id | uuid | FK', and 'role | text'. Draw foreign-key arrows from users.org_id -> organizations.id, memberships.user_id -> users.id, and memberships.org_id -> organizations.id without overlapping the tables.
