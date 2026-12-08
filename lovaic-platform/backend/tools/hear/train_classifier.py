"""
Train the cough classifier on HeAR embeddings from labelled field recordings.

labels.csv columns:  file,label     (label 1 = Board-confirmed silicosis, 0 = ILO 0/0)
Audio files: any format soundfile can read; each is cut into 2 s windows around the loudest parts.

    python train_classifier.py labels.csv recordings/
Writes classifier.joblib, which hear_service.py picks up automatically.
"""
import sys, csv, os
import numpy as np
import soundfile as sf
import joblib
from sklearn.linear_model import LogisticRegression
from sklearn.model_selection import StratifiedKFold, cross_val_score
from hear_service import embed, CLIP


def load16k(path):
    x, sr = sf.read(path, dtype="float32", always_2d=True)
    x = x[:, 0]
    if sr != 16000:
        idx = np.arange(0, len(x), sr / 16000)
        x = np.interp(idx, np.arange(len(x)), x).astype(np.float32)
    return x


def cough_windows(x, k=3):
    hop = 1600
    e = np.array([np.sum(x[i:i + hop] ** 2) for i in range(0, max(1, len(x) - hop), hop)])
    picks = []
    for i in np.argsort(e)[::-1]:
        if all(abs(i - j) > 10 for j in picks):
            picks.append(i)
        if len(picks) == k:
            break
    out = []
    for i in picks:
        s = max(0, i * hop - CLIP // 4)
        c = x[s:s + CLIP]
        out.append(np.pad(c, (0, CLIP - len(c))))
    return out


def main(labels_csv, folder):
    X, y = [], []
    for row in csv.DictReader(open(labels_csv)):
        for w in cough_windows(load16k(os.path.join(folder, row["file"]))):
            X.append(w)
            y.append(int(row["label"]))
    E = embed(np.stack(X))
    y = np.array(y)
    clf = LogisticRegression(max_iter=2000, class_weight="balanced")
    auc = cross_val_score(clf, E, y, cv=StratifiedKFold(5, shuffle=True, random_state=0), scoring="roc_auc")
    print(f"{len(y)} clips, cross-validated AUC {auc.mean():.3f} +/- {auc.std():.3f}")
    clf.fit(E, y)
    joblib.dump(clf, "classifier.joblib")
    print("saved classifier.joblib")


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
