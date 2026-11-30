import json
from pathlib import Path

SUPPLIER = "Aurelia Ceramics"
QUESTION = f"Which products are affected by the {SUPPLIER} outage, and through which component?"
DOCUMENTS = json.loads(
    (Path(__file__).resolve().parents[1] / "data" / "documents.json").read_text(encoding="utf-8")
)

GQL = (
    "MATCH (s:Supplier)-[supply]->(c:Component)<-[use]-(p:Product) "
    "WHERE supply.predicate = 'supplies' AND use.predicate = 'requires' "
    f"AND s.id = 'Supplier:{SUPPLIER}' "
    "RETURN s.id AS supplier, c.id AS component, p.id AS product LIMIT 10"
)


def sample_result(documents=DOCUMENTS):
    assertions = [
        (predicate, subject, target, doc["id"])
        for doc in documents for predicate, subject, target in doc["edges"]
    ]
    paths = [
        {"supplier": supplier, "component": component, "product": product,
         "sourceIds": [supply_id, use_id]}
        for predicate, supplier, component, supply_id in assertions
        if predicate == "supplies" and supplier == SUPPLIER
        for relationship, product, target, use_id in assertions
        if relationship == "requires" and target == component
    ]
    ids = {source_id for path in paths for source_id in path["sourceIds"]}
    sources = [{"id": doc["id"], "title": doc["title"], "text": doc["content"]}
               for doc in documents if doc["id"] in ids]
    return {
        "mode": "sample",
        "graph": {"paths": paths, "sources": sources, "query": GQL},
        "retrieval": {
            "sources": sources,
            "activity": [
                {"type": "Illustrative subquery", "detail": f"Components supplied by {SUPPLIER}"},
                *[
                    {"type": "Illustrative subquery", "detail": f"Products that require {component}"}
                    for component in sorted({path["component"] for path in paths})
                ],
            ],
        },
    }
