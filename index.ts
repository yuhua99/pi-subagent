/**
 * Pi Subagent Extension
 *
 * Registers delegation and control tools plus session event wiring.
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { type AgentConfig, discoverAgents } from "./agents.ts";
import type { SubagentCtlDetails, SubagentDetails, SubagentListDetails } from "./types.ts";
import { registerAgentsCommand } from "./agents/command.ts";
import { createSubagentToggle } from "./agents/toggle.ts";
import { createSubagentExecution } from "./execution/execution.ts";
import { restoreRuns } from "./execution/run_history.ts";
import { holdSettleForSubagents } from "./execution/settle_hold.ts";
import { EXIT_ON_SETTLE_ENV } from "./execution/rex.ts";
import { DISABLED_ENV } from "./execution/runner.ts";
import {
  CTL_TOOL_DESCRIPTION,
  formatSubagentSystemPrompt,
  parseSubagentCtlInvocation,
  parseSubagentInvocation,
  SubagentCtlParams,
  SubagentParams,
  TOOL_DESCRIPTION,
} from "./tool/schema.ts";

type SubagentToolDetails = SubagentDetails | SubagentListDetails | SubagentCtlDetails | undefined;

export default function (pi: ExtensionAPI) {
  if (process.env[DISABLED_ENV]) {
    if (process.env[EXIT_ON_SETTLE_ENV]) pi.on("agent_settled", (_event, ctx) => ctx.shutdown());
    return;
  }

  const toggle = createSubagentToggle(pi);
  registerAgentsCommand(pi, toggle);
  let discoveredAgents: AgentConfig[] = [];
  let discoveredOrchestrator: AgentConfig | null = null;
  const execution = createSubagentExecution(pi, () => discoveredAgents);

  pi.on("session_shutdown", () => execution.shutdown());
  holdSettleForSubagents(pi, () => execution.nextBatchResult());

  pi.on("session_start", async (_event, ctx) => {
    toggle.restoreFromBranch(ctx.sessionManager.getBranch());
    restoreRuns(ctx.sessionManager.getBranch(), ctx.sessionManager.getEntries());

    const discovery = discoverAgents(ctx.cwd, "both");
    discoveredAgents = discovery.agents;
    discoveredOrchestrator = discovery.orchestrator;

    if (ctx.hasUI && (discoveredAgents.length > 0 || discoveredOrchestrator)) {
      const parts: string[] = [];
      if (discoveredAgents.length > 0) {
        parts.push(`Subagents: ${discoveredAgents.map((a) => a.name).join(", ")}`);
      }
      if (discoveredOrchestrator) parts.push(`orchestrator: ${discoveredOrchestrator.name}`);
      ctx.ui.notify(parts.join(" · "), "info");
    }
  });

  pi.on("before_agent_start", async (event) => {
    execution.onAgentStart();
    if (!toggle.isEnabled()) return undefined;
    const parts: string[] = [];
    const orchestratorPrompt = discoveredOrchestrator?.systemPrompt.trim();
    if (orchestratorPrompt) parts.push(orchestratorPrompt);
    if (discoveredAgents.length > 0) parts.push(formatSubagentSystemPrompt(discoveredAgents));
    if (parts.length > 0) event.systemPromptOptions.sections.subagents = parts.join("\n\n");
    return undefined;
  });

  pi.registerTool<typeof SubagentParams, SubagentToolDetails>({
    name: "subagent",
    label: "Subagent",
    description: TOOL_DESCRIPTION,
    parameters: SubagentParams,
    async execute(_toolCallId, params, signal, _onUpdate, ctx) {
      const invocation = parseSubagentInvocation(params);
      if ("error" in invocation) {
        return {
          content: [{ type: "text" as const, text: invocation.error }],
          details: undefined,
        };
      }
      return execution.execute(invocation, ctx, signal);
    },
  });

  pi.registerTool<typeof SubagentCtlParams, SubagentToolDetails>({
    name: "subagent_ctl",
    label: "Subagent control",
    description: CTL_TOOL_DESCRIPTION,
    parameters: SubagentCtlParams,
    async execute(_toolCallId, params) {
      const invocation = parseSubagentCtlInvocation(params);
      if ("error" in invocation) {
        return {
          content: [{ type: "text" as const, text: invocation.error }],
          details: undefined,
        };
      }
      return execution.executeControl(invocation);
    },
  });
}
