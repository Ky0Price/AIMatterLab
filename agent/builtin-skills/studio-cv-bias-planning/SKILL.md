---
name: studio-cv-bias-planning
description: Design CVs and biases with the actual pyGAS library, compare PLUMED semantics, and discuss a scientific formula before drafting a new private CV.
---

# Library-first CV and bias planning

1. Define the observable from the actual structure, topology and scientific question. Check the registered implementation with `inspect_pygas_catalog` and start from suitable existing modules or an approved revision.
2. Trace neighbor data, CV values, switch or reduction and ordered collector output to the bias or CV-only result. Verify shape, index convention, units and periodic domain. Choose a justified reduction for per-atom values and use an explicit length-one adapter for a scalar sent to the fixed-size collector.
3. Cross-check any PLUMED example against the implementation's formula, index convention, PBC, normalization and units. Read the current route's offered [PLUMED](references/plumed.json), [pyGAS](references/pygas.json) or [composition details](references/composition-details.md) as needed.
4. Publish the observable, groups, reduction, units, domain and bias family with actual constructor values and provenance. Distinguish software defaults, derived values, user choices and proposals.
5. Render against the same workflow and current graph/source receipt. Reconcile manual edits and keep generated source paired with its graph. Verify the serialized artifact by reloading on an authorized target. Use compatible target preflight for selected AOTI or dual formats and keep the chosen backend fixed.

Use the catalog to distinguish design, concrete composition and reweighting. For a paper design read the offered [umbrella](references/umbrella.md) or [well-tempered metadynamics](references/wtmetad.md) guide. Use workflow authoring guidance for file and graph mechanics.

## When a CV is missing

Explain why existing combinations miss the observable. Describe the formula, units, groups and periodicity. If the user asks for a private primitive, use the current conversation's draft route and [custom definition review](references/custom-review.md). The human separately reviews the formula, generated code and numerical evidence for the selected revision before reuse.
