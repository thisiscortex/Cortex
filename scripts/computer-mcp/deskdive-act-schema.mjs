// Input schema for `desktop_act`, taken from the pinned DeskDive CLI
// (addons/deskdive, `deskdive mcp` tools/list) so the agent sees every field
// of every action instead of guessing them. Two deliberate edits: the semantic
// `update` branch is removed (policy refuses it) and `envelope`/`action` are
// required. deskdive-tools.test.mjs compares this with the bundled binary, so a
// DeskDive bump that changes the schema fails loudly rather than drifting.
export const DESKDIVE_ACT_INPUT_SCHEMA = Object.freeze({
  "additionalProperties": false,
  "properties": {
    "action": {
      "additionalProperties": false,
      "description": "Exactly one action key (for stopping or clearing overlays, use session_stop or overlay_annotate with shapes: []).",
      "maxProperties": 1,
      "minProperties": 1,
      "properties": {
        "arrow": {
          "properties": {
            "from": {
              "properties": {
                "x": {
                  "maximum": 1,
                  "minimum": 0,
                  "type": "number"
                },
                "y": {
                  "maximum": 1,
                  "minimum": 0,
                  "type": "number"
                }
              },
              "required": [
                "x",
                "y"
              ],
              "type": "object"
            },
            "to": {
              "properties": {
                "x": {
                  "maximum": 1,
                  "minimum": 0,
                  "type": "number"
                },
                "y": {
                  "maximum": 1,
                  "minimum": 0,
                  "type": "number"
                }
              },
              "required": [
                "x",
                "y"
              ],
              "type": "object"
            }
          },
          "required": [
            "from",
            "to"
          ],
          "type": "object"
        },
        "box": {
          "properties": {
            "bounds": {
              "properties": {
                "height": {
                  "minimum": 0,
                  "type": "integer"
                },
                "width": {
                  "minimum": 0,
                  "type": "integer"
                },
                "x": {
                  "type": "integer"
                },
                "y": {
                  "type": "integer"
                }
              },
              "required": [
                "x",
                "y",
                "width",
                "height"
              ],
              "type": "object"
            }
          },
          "required": [
            "bounds"
          ],
          "type": "object"
        },
        "circle": {
          "properties": {
            "center": {
              "properties": {
                "x": {
                  "maximum": 1,
                  "minimum": 0,
                  "type": "number"
                },
                "y": {
                  "maximum": 1,
                  "minimum": 0,
                  "type": "number"
                }
              },
              "required": [
                "x",
                "y"
              ],
              "type": "object"
            },
            "radius_px": {
              "exclusiveMinimum": 0,
              "type": "number"
            }
          },
          "required": [
            "center",
            "radius_px"
          ],
          "type": "object"
        },
        "click": {
          "properties": {
            "button": {
              "enum": [
                "left",
                "right",
                "middle"
              ],
              "type": "string"
            },
            "count": {
              "maximum": 255,
              "minimum": 1,
              "type": "integer"
            },
            "target": {
              "additionalProperties": false,
              "maxProperties": 1,
              "minProperties": 1,
              "properties": {
                "point": {
                  "properties": {
                    "x": {
                      "maximum": 1,
                      "minimum": 0,
                      "type": "number"
                    },
                    "y": {
                      "maximum": 1,
                      "minimum": 0,
                      "type": "number"
                    }
                  },
                  "required": [
                    "x",
                    "y"
                  ],
                  "type": "object"
                },
                "query": {
                  "type": "string"
                }
              },
              "type": "object"
            }
          },
          "required": [
            "target",
            "button",
            "count"
          ],
          "type": "object"
        },
        "drag": {
          "properties": {
            "from": {
              "additionalProperties": false,
              "maxProperties": 1,
              "minProperties": 1,
              "properties": {
                "point": {
                  "properties": {
                    "x": {
                      "maximum": 1,
                      "minimum": 0,
                      "type": "number"
                    },
                    "y": {
                      "maximum": 1,
                      "minimum": 0,
                      "type": "number"
                    }
                  },
                  "required": [
                    "x",
                    "y"
                  ],
                  "type": "object"
                },
                "query": {
                  "type": "string"
                }
              },
              "type": "object"
            },
            "to": {
              "additionalProperties": false,
              "maxProperties": 1,
              "minProperties": 1,
              "properties": {
                "point": {
                  "properties": {
                    "x": {
                      "maximum": 1,
                      "minimum": 0,
                      "type": "number"
                    },
                    "y": {
                      "maximum": 1,
                      "minimum": 0,
                      "type": "number"
                    }
                  },
                  "required": [
                    "x",
                    "y"
                  ],
                  "type": "object"
                },
                "query": {
                  "type": "string"
                }
              },
              "type": "object"
            }
          },
          "required": [
            "from",
            "to"
          ],
          "type": "object"
        },
        "inspect": {
          "properties": {
            "target": {
              "additionalProperties": false,
              "maxProperties": 1,
              "minProperties": 1,
              "properties": {
                "point": {
                  "properties": {
                    "x": {
                      "maximum": 1,
                      "minimum": 0,
                      "type": "number"
                    },
                    "y": {
                      "maximum": 1,
                      "minimum": 0,
                      "type": "number"
                    }
                  },
                  "required": [
                    "x",
                    "y"
                  ],
                  "type": "object"
                },
                "query": {
                  "type": "string"
                }
              },
              "type": "object"
            }
          },
          "type": "object"
        },
        "key": {
          "properties": {
            "chord": {
              "items": {
                "type": "string"
              },
              "minItems": 1,
              "type": "array"
            }
          },
          "required": [
            "chord"
          ],
          "type": "object"
        },
        "label": {
          "properties": {
            "at": {
              "properties": {
                "x": {
                  "maximum": 1,
                  "minimum": 0,
                  "type": "number"
                },
                "y": {
                  "maximum": 1,
                  "minimum": 0,
                  "type": "number"
                }
              },
              "required": [
                "x",
                "y"
              ],
              "type": "object"
            },
            "text": {
              "type": "string"
            }
          },
          "required": [
            "at",
            "text"
          ],
          "type": "object"
        },
        "move": {
          "properties": {
            "target": {
              "additionalProperties": false,
              "maxProperties": 1,
              "minProperties": 1,
              "properties": {
                "point": {
                  "properties": {
                    "x": {
                      "maximum": 1,
                      "minimum": 0,
                      "type": "number"
                    },
                    "y": {
                      "maximum": 1,
                      "minimum": 0,
                      "type": "number"
                    }
                  },
                  "required": [
                    "x",
                    "y"
                  ],
                  "type": "object"
                },
                "query": {
                  "type": "string"
                }
              },
              "type": "object"
            }
          },
          "required": [
            "target"
          ],
          "type": "object"
        },
        "scroll": {
          "properties": {
            "delta": {
              "type": "integer"
            },
            "target": {
              "additionalProperties": false,
              "maxProperties": 1,
              "minProperties": 1,
              "properties": {
                "point": {
                  "properties": {
                    "x": {
                      "maximum": 1,
                      "minimum": 0,
                      "type": "number"
                    },
                    "y": {
                      "maximum": 1,
                      "minimum": 0,
                      "type": "number"
                    }
                  },
                  "required": [
                    "x",
                    "y"
                  ],
                  "type": "object"
                },
                "query": {
                  "type": "string"
                }
              },
              "type": "object"
            }
          },
          "required": [
            "target",
            "delta"
          ],
          "type": "object"
        },
        "text": {
          "type": "string"
        },
        "wait": {
          "properties": {
            "nanos": {
              "minimum": 0,
              "type": "integer"
            },
            "secs": {
              "minimum": 0,
              "type": "integer"
            }
          },
          "required": [
            "secs",
            "nanos"
          ],
          "type": "object"
        }
      },
      "type": "object"
    },
    "envelope": {
      "properties": {
        "command_id": {
          "type": "string"
        },
        "generation_id": {
          "minimum": 0,
          "type": "integer"
        },
        "observation_id": {
          "type": [
            "integer",
            "null"
          ]
        },
        "scene_revision": {
          "minimum": 0,
          "type": "integer"
        },
        "seq": {
          "minimum": 0,
          "type": "integer"
        },
        "session_id": {
          "type": "string"
        }
      },
      "required": [
        "session_id",
        "generation_id",
        "seq",
        "command_id",
        "scene_revision"
      ],
      "type": "object",
      "description": "Copied from the latest desktop_observe result (session_id, generation_id, seq, scene_revision, observation_id) with a fresh unique command_id."
    }
  },
  "type": "object",
  "required": [
    "envelope",
    "action"
  ]
});
