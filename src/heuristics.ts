/* The AX Field Guide's 16 heuristics (spektiv.io/field-guide, CC BY 4.0). Every finding links to one. */

export const HEURISTICS: Record<string, { title: string; url: string }> = Object.fromEntries(
  (
    [
      ["H-01", "Continuous State Anchoring", "continuous-state-anchoring"],
      ["H-02", "Affirmative Null Observations", "affirmative-null-observations"],
      ["H-03", "Token Hygiene & High Observation Yield", "token-hygiene"],
      ["H-04", "Freshness & Context Half-Life", "freshness-and-half-life"],
      ["H-05", "Align with Interface Priors", "align-with-interface-priors"],
      ["H-06", "Deterministic Envelopes & Schema Uniformity", "deterministic-envelopes"],
      ["H-07", "Local Handles & Progressive Disclosure", "local-handles-progressive-disclosure"],
      ["H-08", "Compositional Accelerators", "compositional-accelerators"],
      ["H-09", "Executable, Just-in-Time Micro-Docs", "jit-micro-docs"],
      ["H-10", "Poka-Yoke Boundaries", "poka-yoke-boundaries"],
      ["H-11", "Errors as Steering Prompts", "errors-as-steering-prompts"],
      ["H-12", "Cheap Speculation & Declared Blast Radius", "speculation-and-blast-radius"],
      ["H-13", "Explicit Trust Boundaries", "explicit-trust-boundaries"],
      ["H-14", "Memory Metabolism", "memory-metabolism"],
      ["H-15", "Temporal Proprioception & Verification Gates", "temporal-proprioception"],
      ["H-16", "Calibrated Discovery", "calibrated-discovery"],
    ] as const
  ).map(([code, title, slug]) => [code, { title, url: `https://spektiv.io/field-guide/heuristics/${slug}` }])
);
