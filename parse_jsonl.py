import json
with open("/root/.claude/projects/-workspace-jotl97ayswo1/48ee539e-8fe6-4b89-af8b-fe2094c0c232.jsonl", "r") as f:
    lines = f.readlines()

for line in lines:
    data = json.loads(line)
    if data.get("type") == "user" and data.get("message", {}).get("role") == "user":
        content = data["message"]["content"]
        if isinstance(content, list):
            for c in content:
                if isinstance(c, dict) and c.get("type") == "text":
                    text = c.get("text", "")
                    if "你是一个专业的 Web 开发工程师" in text:
                        print("--- PROMPT ---")
                        # It might have a user message appended at the end
                        # Let's see the end of this string
                        parts = text.split("\n\n")
                        print("Last 10 paragraphs of the prompt:")
                        for p in parts[-10:]:
                            print("P:", p)
