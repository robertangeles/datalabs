# Product principles

Archos DataLabs helps data modellers and database designers design, document
and version databases on their own machine.

1. **Own the model.** Store models as local files and use Git for version
   history. Core modelling does not need an account or a hosted service.
2. **Keep meaning connected.** Link conceptual, logical and physical models.
   Connect columns to glossary terms and record lineage so readers can trace
   a field back to its business meaning and sources.
3. **Put the modeller in control.** Reverse engineer live schemas read-only.
   Compare starts with every difference ignored. Database changes are emitted
   as SQL for the user to inspect and run, not applied by DataLabs.
4. **State limits plainly.** Distinguish a dialect we can generate from a
   version we have tested. Mark changes the target cannot express with
   `-- MANUAL:` and explain why.

Sources: [README](../README.md#features) · [Database support](../README.md#databases)
· [Limits](../README.md#limits-stated-plainly).
