# Bug Report Template

## Bug title

Multiple lint errors.

## Summary

While building a new feature multiple lint errors appeared.

## Observed behavior

No effects on usage noticed.

## Steps to reproduce

1. run lint testing

## Frequency

Always

## Severity

Low

## Constraints

* Do not refactor unrelated code.
* Prefer the smallest safe fix.
* Do not change intended product behavior beyond this bug.
* If a schema change is needed, flag it — it requires human approval.

## Definition of done

* [ ] Bug is reproduced or clearly explained if not reproducible
* [ ] Regression test added or updated
* [ ] Fix is minimal
* [ ] Tests pass (`npm run test`)
* [ ] Lint passes (`npm run lint`)
* [ ] Build passes (`npm run build`)
* [ ] Reviewer approves
