# Total and anonymous user counts

Only the operator runs production Convex commands. After deployment, give the operator this
command to run from the repository root. Never run it on their behalf.

```sh
pnpm --filter backend exec convex run --prod users:countByAnonymity
```

The count spans multiple reads. Concurrent changes can affect the result. If the function is
unavailable or stops early, leave both totals unknown. Never substitute a sample or a full scan.
