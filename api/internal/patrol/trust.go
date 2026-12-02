package patrol

import "fmt"

// EvaluateTrust decides whether a trigger may dispatch.
// L0: read tools only. Write tools → escalate.
// L1: manual may write; cron and webhook may write only when the skill sets
// cron_actuation=confirm, otherwise the run is recorded as escalated.
// L2: always escalate (reserved).
// "escalated" is a run result only: it creates no approval card and pages no one.
func EvaluateTrust(skill PatrolSkill, trigger Trigger, writeTools map[string]struct{}) gateDecision {
	writes := writeToolsIn(skill.MCPTools, writeTools)
	switch skill.TrustLevel {
	case TrustL0:
		if len(writes) > 0 {
			return gateDecision{
				Allow:  false,
				Result: ResultEscalated,
				Reason: fmt.Sprintf("L0 patrol cannot use write tools: %v", writes),
			}
		}
		return gateDecision{Allow: true}
	case TrustL1:
		if (trigger == TriggerCron || trigger == TriggerWebhook) && skill.CronActuation != CronActuationConfirm {
			return gateDecision{
				Allow:  false,
				Result: ResultEscalated,
				Reason: "L1 automated trigger may not write unless the skill sets cron_actuation: confirm",
			}
		}
		return gateDecision{Allow: true}
	case TrustL2:
		return gateDecision{
			Allow:  false,
			Result: ResultEscalated,
			Reason: "L2 patrol is reserved; automatic execution escalates",
		}
	default:
		return gateDecision{
			Allow:  false,
			Result: ResultEscalated,
			Reason: fmt.Sprintf("unknown trust_level %q", skill.TrustLevel),
		}
	}
}
