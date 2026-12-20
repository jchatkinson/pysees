import { GUIDE } from './guide'
import { toolList } from './index'

/** `/llms.txt` (plan §3 A): what an LLM needs to work with PySees, from the same guide and tool list the agent tools use. */
export function llmsTxt(): string {
  const tools = toolList()
  return `# PySees

> PySees is a web studio for building, running and post-processing structural models (OpenSees-style: nodes, elements, materials,
> sections, load patterns). Analysis runs in the browser on Carapace, a finite-element engine that follows OpenSees.

There are two ways for an LLM to work with PySees:

1. **Agent tools (MCP).** pysees-mcp connects an MCP client (Claude Desktop, Claude Code, others) to the Studio open in the user's
   browser: the agent builds, runs and checks the model while the user watches. Setup: https://pysees.app/docs/getting-started/connect-an-ai
2. **A script the user opens.** Write an OpenSeesPy script (\`import openseespy.opensees as ops\`, \`ops.model('basic', '-ndm', 3, '-ndf', 6)\`,
   then model commands). File › Import reads it statically: constants and arithmetic are evaluated; loops, functions and conditionals are
   skipped and reported, so write every command out. Analysis commands are ignored on import: set the analysis in the Studio.

## Docs

- [Documentation](https://pysees.app/docs): the Studio, modelling, analysis and results
- [Supported features](https://pysees.app/docs/carapace/supported-features): what Carapace runs
- [Verification](https://pysees.app/verification): Carapace against OpenSees, case by case

${Object.entries(GUIDE).map(([k, v]) => `## Guide: ${k}\n\n${v}`).join('\n\n')}

## Agent tools

${tools.map((t) => `- \`${t.name}\`: ${t.description}`).join('\n')}
`
}
