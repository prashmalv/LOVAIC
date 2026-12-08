# HeAR acoustic service for SilicoScreen

Google's HeAR (Health Acoustic Representations) turns 2-second, 16 kHz cough clips into
512-d embeddings; a small classifier trained on Board-confirmed camp recordings turns
those into a silicosis-risk probability.

It runs as a separate service (TensorFlow + gated Hugging Face model `google/hear`), so
the main LOVAIC API image stays light:

    pip install fastapi uvicorn "tensorflow>=2.15" huggingface_hub numpy scikit-learn joblib soundfile
    huggingface-cli login            # accept the google/hear terms first
    uvicorn hear_service:app --host 0.0.0.0 --port 8100

Point LOVAIC at it with `LOVAIC_HEAR_URL=http://<host>:8100`. The Field camp triage tab
then sends each detected cough to `/predict` (via `/api/silicosis/field/hear`) and uses the
classifier probability instead of the on-device acoustic index.

Train the classifier once labelled recordings exist (`labels.csv`: `file,label`, 1 = Board-
confirmed silicosis, 0 = ILO 0/0):

    python train_classifier.py labels.csv recordings/

The offline field app (`frontend/public/silicoscreen/field-app.html`) can call the same
service directly via its Settings → HeAR server address.
