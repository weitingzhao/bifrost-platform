package actions

import (
	"encoding/json"
	"io"
	"net/http"

	"github.com/go-chi/chi/v5"
)

// ClassifyView is the POST /api/v1/actions/{id}/classify answer: the level a
// request with these params gets, and the action's level before params.
type ClassifyView struct {
	Action   string `json:"action"`
	Tier     Tier   `json:"tier"`
	BaseTier Tier   `json:"base_tier"`
}

const maxClassifyBody = 256 << 10

// HandleClassify serves POST /api/v1/actions/{id}/classify with body
// {"params": {...}}. It runs the same normalising and levelling a new
// request runs, and creates or writes nothing, so a page can tell whether a
// control leads to a direct call or a card without copying the rules.
func HandleClassify(w http.ResponseWriter, r *http.Request) {
	act, ok := ByID(chi.URLParam(r, "id"))
	if !ok {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "unknown action"})
		return
	}
	var body struct {
		Params map[string]any `json:"params"`
	}
	raw, err := io.ReadAll(io.LimitReader(r.Body, maxClassifyBody+1))
	if err != nil || len(raw) > maxClassifyBody {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "body unreadable or larger than 256 KiB"})
		return
	}
	if len(raw) > 0 {
		if err := json.Unmarshal(raw, &body); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "body must be {\"params\": {...}}: " + err.Error()})
			return
		}
	}
	norm, err := act.Normalize(body.Params)
	if err == nil {
		err = NormalizeRunner(act.ID, norm)
	}
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	if missing := act.Missing(norm); missing != "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "missing param: " + missing})
		return
	}
	writeJSON(w, http.StatusOK, ClassifyView{Action: act.ID, Tier: act.TierOf(r.Context(), norm), BaseTier: act.Tier})
}
