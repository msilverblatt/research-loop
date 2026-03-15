"""
Iris classifier — the file the agent edits.

The agent modifies this script to test different models, hyperparameters,
feature selections, and preprocessing strategies. The MCP server runs it
and reads the JSON output.

Output format (last line of stdout):
  {"accuracy": 0.96, "f1": 0.95, "model": "RandomForest", "params": {...}}
"""
import json
import sys
from sklearn.datasets import load_iris
from sklearn.model_selection import cross_val_score
from sklearn.ensemble import RandomForestClassifier

# ─── CONFIG (agent edits this section) ───────────────────────────────
model = RandomForestClassifier(
    n_estimators=100,
    max_depth=3,
    random_state=42,
)
feature_indices = [0, 1, 2, 3]  # all 4 features
cv_folds = 5
# ─────────────────────────────────────────────────────────────────────

X, y = load_iris(return_X_y=True)
X = X[:, feature_indices]

accuracy_scores = cross_val_score(model, X, y, cv=cv_folds, scoring="accuracy")
f1_scores = cross_val_score(model, X, y, cv=cv_folds, scoring="f1_macro")

result = {
    "accuracy": round(float(accuracy_scores.mean()), 4),
    "accuracy_std": round(float(accuracy_scores.std()), 4),
    "f1": round(float(f1_scores.mean()), 4),
    "f1_std": round(float(f1_scores.std()), 4),
    "model": type(model).__name__,
    "params": model.get_params(),
    "features_used": len(feature_indices),
}

print(json.dumps(result))
