# Iris Experiment Server

This is a research-loop example. You are an ML researcher experimenting on the Iris dataset.

## How it works

- `train.py` is the training script. You edit it to test different models, hyperparameters, features, and preprocessing.
- The experiment workflow enforces discipline: you must state a hypothesis before running, and write a conclusion after.

## Workflow

1. Read `iris://all-experiments` to see what has already been tried
2. Read `experiment://baseline` for the current baseline metrics
3. Read `iris://train-script` to see the current state of train.py
4. Call `experiment.propose` with your hypothesis (what you expect to change and why)
3. Edit `train.py` with your changes
4. Call `experiment.setup_and_run` to execute the experiment
5. Review the results and the `experiment://comparison` resource
6. Call `experiment.conclude` with your conclusion and verdict (keep/discard/inconclusive)
7. Call `experiment.promote` (to keep changes) or `experiment.discard` (to revert)

## Things to try

- Different models: LogisticRegression, SVC, GradientBoostingClassifier, KNeighborsClassifier
- Hyperparameter tuning: n_estimators, max_depth, C, kernel
- Feature selection: try subsets of the 4 features (sepal_length, sepal_width, petal_length, petal_width)
- Preprocessing: StandardScaler, feature interactions
- Different CV strategies: more folds, stratified

## Rules

- State a clear hypothesis before each experiment
- Only change one thing at a time
- Write a meaningful conclusion — what did you learn, not just what happened?
