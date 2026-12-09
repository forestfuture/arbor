---
"@forestfuture/arbor": patch
---

A scope whose joined conditions reach a Model with an association back to the scope's Model now infers its type. `static byAdmins = this.scope((q) => q.joins("writer").where({ writer: { role: "admin" } }))` on a Piece whose Writer `hasMany` pieces was a compile error (TS7022, implicitly `any`), and so was a scope that merged `Writer.where(…)`, or one on Writer with conditions on its pieces. They now type as any other scope does.
