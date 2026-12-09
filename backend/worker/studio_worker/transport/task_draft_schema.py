# Generated from contracts/workflows/task-draft.schema.json by sync-tool-contracts.mjs.
import json

TASK_DRAFT_SCHEMA = json.loads(r'''{
  "type": "object",
  "required": ["task_id", "name", "steps", "parameters", "missing_fields"],
  "additionalProperties": false,
  "properties": {
    "task_id": {"type": "string"},
    "name": {"type": "string", "minLength": 1, "maxLength": 200},
    "steps": {
      "type": "array",
      "maxItems": 80,
      "items": {"anyOf": [
        {"type": "string"},
        {
          "type": "object",
          "required": ["id", "title", "fields"],
          "additionalProperties": false,
          "properties": {
            "id": {"type": "string", "minLength": 1},
            "title": {"type": "string", "minLength": 1},
            "description": {"type": "string"},
            "tool": {"type": "string"},
            "tool_function": {
              "type": "object", "additionalProperties": false,
              "description": "Optional exact registered function for form presentation only. This is not an execution binding or permission.",
              "required": ["package_id", "package_version", "function_id"],
              "properties": {
                "package_id": {"type": "string", "maxLength": 63, "pattern": "^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$"},
                "package_version": {"type": "string", "pattern": "^[a-f0-9]{64}$"},
                "function_id": {"type": "string", "maxLength": 96, "pattern": "^[a-z][a-z0-9]*(?:[.-][a-z0-9]+)*$"}
              }
            },
            "optional": {"type": "boolean"},
            "fields": {
              "type": "array",
              "maxItems": 100,
              "items": {
                "type": "object",
                "required": ["key", "label", "type", "required"],
                "additionalProperties": false,
                "properties": {
                  "key": {"type": "string"},
                  "label": {"type": "string", "minLength": 1},
                  "type": {"type": "string", "enum": ["text", "number", "integer", "boolean", "file", "files", "list", "object", "select", "multiline"]},
                  "required": {"type": "boolean"},
                  "advanced": {"type": "boolean", "description": "Legacy tier hint; display takes precedence."},
                  "display": {
                    "type": "object", "additionalProperties": false,
                    "description": "Presentation only; keep just a few primary fields. Higher priority appears first in its tier, with declaration order for ties.",
                    "required": ["priority", "advanced"],
                    "properties": {
                      "priority": {"type": "integer", "minimum": 0, "maximum": 100},
                      "advanced": {"type": "boolean", "description": "False = primary; true = secondary parameters."},
                      "reason": {"type": "string", "minLength": 1, "maxLength": 4000}
                    }
                  },
                  "reference_only": {"type": "boolean", "description": "For file or files fields. True is allowed only for dot-path keys under provenance.* or references.* and keeps the field available without automatically adding the file to the execution input list. False keeps ordinary input behavior."},
                  "default": {"type": ["string", "number", "boolean", "null"]},
                  "default_source": {"type": "string", "maxLength": 2000},
                  "unit": {"type": "string", "maxLength": 40},
                  "description": {"type": "string", "maxLength": 2000},
                  "options": {"type": "array", "maxItems": 100, "items": {"type": "string"}}
                }
              }
            }
          }
        }
      ]}
    },
    "parameters": {"type": "object"},
    "missing_fields": {"type": "array", "items": {"type": "string", "minLength": 1, "maxLength": 2000}}
  }
}''')
