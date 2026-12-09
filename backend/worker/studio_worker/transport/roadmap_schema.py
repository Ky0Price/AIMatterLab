# Generated from contracts/workflows/roadmap.schema.json by sync-tool-contracts.mjs.
import json

ROADMAP_SCHEMA = json.loads(r'''{
  "$id": "studio.workflow-roadmap/1",
  "type": "object",
  "additionalProperties": false,
  "required": ["schema_version", "resources", "inputs", "steps", "outputs"],
  "properties": {
    "schema_version": {"type": "integer", "const": 1},
    "tool_group":{"type":"object","additionalProperties":false,"required":["id","version"],"properties":{
      "id":{"type":"string","pattern":"^[a-z][a-z0-9.-]{0,95}$"},"version":{"type":"string","pattern":"^[a-f0-9]{64}$"}
    },"description":"Optional exact saved AIMatterLab tool-group version instantiated by these step IDs."},
    "resources": {
      "type": "array", "maxItems": 256,
      "items": {
        "type": "object", "additionalProperties": false, "required": ["id", "label"],
        "properties": {
          "id": {"type": "string", "pattern": "^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$"},
          "label": {"type": "string", "pattern": "\\S", "maxLength": 160},
          "short_label": {"type":"string","pattern":"^\\S(?:[^\\r\\n]*\\S)?$","maxLength":16,"description":"Compact display name for this resource. Keep its full name in label."},
          "format": {"type": "string", "pattern": "\\S", "maxLength": 80},
          "requirements": {"type": "array", "maxItems": 12, "items": {"type": "string", "pattern": "\\S", "maxLength": 240}, "description": "Observable requirements for this resource, such as fields, units, sampling interval or time coverage."},
          "checks": {"type":"array","maxItems":48,"items":{"type":"object","additionalProperties":false,"required":["requirement","fact","op","value"],"properties":{
            "requirement":{"type":"string","minLength":1,"maxLength":240},"fact":{"type":"string","pattern":"^[a-z][a-z0-9_]{0,63}$"},
            "op":{"type":"string","enum":["eq","ge","le","contains"]},"value":{"type":["number","string"],"maxLength":160}
          }},"description":"Checks against observed output facts, linked to the exact original requirement text."},
          "field": {"type": "string", "maxLength": 200, "description": "Existing task parameter dot path for an initial input."},
          "file_name": {"type": "string", "pattern": "^[^/\\\\\\u0000-\\u001f]+$", "maxLength": 255, "description": "Select one exact basename from the bound file field or files list."},
          "basis": {"type": "string", "enum": ["user", "inferred"], "description": "User-specified or inferred initial input / requested deliverable. An omitted basis at a boundary is unconfirmed."}
        }
      }
    },
    "inputs": {"type": "array", "maxItems": 256, "items": {"type": "string", "maxLength": 64}, "description": "Initial resource IDs."},
    "steps": {
      "type": "array", "maxItems": 80,
      "items": {
        "type": "object", "additionalProperties": false, "required": ["id", "tool", "label", "inputs", "outputs"],
        "properties": {
          "id": {"type": "string", "pattern": "^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$"},
          "tool": {"type": "string", "pattern": "\\S", "maxLength": 160},
          "parameter_field":{"type":"string","maxLength":200,"description":"Optional dot path into the task form containing this invocation's engine parameters."},
          "label": {"type": "string", "pattern": "\\S", "maxLength": 160},
          "short_label": {"type":"string","pattern":"^\\S(?:[^\\r\\n]*\\S)?$","maxLength":16,"description":"Compact display name for this invocation. Keep its full name in label."},
          "depends_on": {"type":"array","maxItems":79,"items":{"type":"string","pattern":"^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$"},"description":"Step IDs that must succeed before this invocation starts. Transfer input data through named ports."},
          "components": {"type":"array","maxItems":16,"description":"Components bound inside this invocation by its execution adapter.","items":{
            "type":"object","additionalProperties":false,"required":["id","role"],"properties":{
              "id":{"type":"string","pattern":"^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$"},
              "role":{"type":"string","pattern":"^[a-z][a-z0-9._-]{0,63}$"},
              "label":{"type":"string","pattern":"\\S","maxLength":160},
              "short_label":{"type":"string","pattern":"^\\S(?:[^\\r\\n]*\\S)?$","maxLength":16}
            }
          }},
          "runtime_labels": {"type":"object","additionalProperties":false,"description":"Display names for the corresponding runtime ports. An omitted full label uses the original runtime name.","properties":{
            "top":{"type":"object","additionalProperties":false,"required":["short_label"],"properties":{"short_label":{"type":"string","pattern":"^\\S(?:[^\\r\\n]*\\S)?$","maxLength":16},"label":{"type":"string","pattern":"\\S","maxLength":160}}},
            "bottom":{"type":"object","additionalProperties":false,"required":["short_label"],"properties":{"short_label":{"type":"string","pattern":"^\\S(?:[^\\r\\n]*\\S)?$","maxLength":16},"label":{"type":"string","pattern":"\\S","maxLength":160}}}
          }},
          "inputs": {"type": "array", "maxItems": 64, "items": {
            "type": "object", "additionalProperties": false, "required": ["port", "resource"],
            "properties": {"port": {"type": "string", "pattern": "^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$"}, "resource": {"type": "string", "maxLength": 64}}
          }},
          "outputs": {"type": "array", "maxItems": 64, "items": {
            "type": "object", "additionalProperties": false, "required": ["port", "resource"],
            "properties": {"port": {"type": "string", "pattern": "^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$"}, "resource": {"type": "string", "maxLength": 64}}
          }},
          "runtime": {"type": "object", "additionalProperties": false, "description": "Legacy named in-process components. New drafts use components.",
            "properties": {"top": {"type": "string", "pattern": "\\S", "maxLength": 120}, "bottom": {"type": "string", "pattern": "\\S", "maxLength": 120}}
          }
        }
      }
    },
    "outputs": {"type": "array", "maxItems": 256, "items": {"type": "string", "maxLength": 64}, "description": "Requested final resource IDs, in user-facing order."},
    "display_groups": {
      "type": "array", "maxItems": 32,
      "description": "Optional conversation-local semantic groups for display only, not registered tool_group versions. Members may be non-adjacent. Never merge, reorder or replace the real invocations.",
      "items": {
        "type": "object", "additionalProperties": false, "required": ["id", "label", "members"],
        "properties": {
          "id": {"type": "string", "pattern": "^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$"},
          "label": {"type": "string", "pattern": "\\S", "maxLength": 160},
          "members": {"type": "array", "minItems": 1, "maxItems": 80, "uniqueItems": true, "items": {"type": "string", "pattern": "^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$"}, "description": "Existing invocation IDs, not tool names. This order is for display only."},
          "primary": {
            "type": "array", "maxItems": 12,
            "items": {
              "type": "object", "additionalProperties": false, "required": ["kind", "label"],
              "properties": {
                "kind": {"type": "string", "enum": ["note", "resource", "field", "native"]},
                "label": {"type": "string", "pattern": "\\S", "maxLength": 160},
                "text": {"type": "string", "pattern": "\\S", "maxLength": 400, "description": "For kind note only: read-only context, not an input or observed result."},
                "step_id": {"type": "string", "pattern": "^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$", "description": "For resource, field or native: one exact member invocation."},
                "resource_id": {"type": "string", "pattern": "^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$", "description": "For kind resource only: read-only reference to an input or output on that member."},
                "field": {"type": "string", "maxLength": 200, "description": "For kind field only: full dot path of one explicitly declared form field below the member's parameter_field. Unproven, shared or non-scalar controls are read-only; never use a port as an edit path."},
                "port": {"type": "string", "pattern": "^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$", "description": "For kind native only: exact input port on that member, bound to an initial resource (not a produced artifact)."},
                "row_id": {"type": "string", "pattern": "^[a-z][a-z0-9-]{0,63}$", "description": "For kind native only: exact row ID from the adapter's authorized native input view, not a file name or line number."},
                "stage": {"type": "integer", "minimum": 1, "maximum": 2147483647, "description": "For kind native only: exact 1-based native stage ID from the same view."}
              },
              "oneOf": [
                {"properties": {"kind": {"const": "note"}}, "required": ["text"], "not": {"anyOf": [{"required": ["step_id"]}, {"required": ["resource_id"]}, {"required": ["field"]}, {"required": ["port"]}, {"required": ["row_id"]}, {"required": ["stage"]}]}},
                {"properties": {"kind": {"const": "resource"}}, "required": ["step_id", "resource_id"], "not": {"anyOf": [{"required": ["text"]}, {"required": ["field"]}, {"required": ["port"]}, {"required": ["row_id"]}, {"required": ["stage"]}]}},
                {"properties": {"kind": {"const": "field"}}, "required": ["step_id", "field"], "not": {"anyOf": [{"required": ["text"]}, {"required": ["resource_id"]}, {"required": ["port"]}, {"required": ["row_id"]}, {"required": ["stage"]}]}},
                {"properties": {"kind": {"const": "native"}}, "required": ["step_id", "port", "row_id", "stage"], "not": {"anyOf": [{"required": ["text"]}, {"required": ["resource_id"]}, {"required": ["field"]}]}}
              ]
            }
          }
        }
      }
    }
  }
}''')
