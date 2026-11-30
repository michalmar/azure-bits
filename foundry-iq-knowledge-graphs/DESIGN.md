# Workbench design

The shared Azure Bits shell frames two distinct views of one run. The **Entity
graph** tab shows sets of entities, directed relationships, and citations. The
**Agentic retrieval** tab shows searches and retrieved passages. The controls
always run both paths against the same question; changing tabs never reruns
anything.

The dataset diagram uses SVG circles, labeled arrows, and a layered layout
with a vertical layout on narrower screens. It needs no WebGL, CDN, or runtime
dependency. Returned relationships are emphasized with thicker strokes and a
visible caption; the source graph stays visible for comparison. A text list
exposes the same roles and relationships without relying on the diagram.
