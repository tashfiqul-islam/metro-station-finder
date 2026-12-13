# Maps live check runbook

The runbook is split by task. Each part is 12 KB or less. The owner runs the check by hand. CI and agents never run it.

| Part                                                     | Use it to                                                                         |
| -------------------------------------------------------- | --------------------------------------------------------------------------------- |
| [Setup and run](maps-live-check-runbook-run.md)          | prepare the Google Cloud console, then run `smoke:live`                           |
| [Reading the result](maps-live-check-runbook-results.md) | read each report line; see which Routes SKU was billed and what past runs settled |
