## Local LLM provider

The Local provider does not implement a new agent protocol. It reuses an
isolated Codex app-server as an agent harness and translates its Responses-style
requests to a configured OpenAI-compatible `/v1/chat/completions` endpoint.

