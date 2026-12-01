"""
Fasal Rakshak (फ़सल रक्षक) — AI crop disease & pest advisor for Rajasthan smallholders.

Pipeline for one leaf photo:
  1. Plant gate      — is this actually a crop/leaf photo? (vision model)
  2. Diagnosis       — which disease/pest of the farmer's selected crop (vision model,
                       restricted to that crop's classes + "healthy")
  3. Severity        — % of discoloured leaf tissue (OpenCV colour segmentation)
  4. Advice          — remedy in Hindi + spoken Marwari text, from the agronomy KB
  5. Linkage         — nearest KVK + input dealers that stock the remedy
  6. Feedback        — farmer/expert confirmation stored for retraining

Demo engine: zero-shot CLIP (ViT-B/16) over agronomist-written symptom descriptions.
Production (Phase 1/2 of the proposal): a quantised CNN fine-tuned on annotated
Rajasthan field images, exported to TFLite for fully offline on-phone inference.
If the vision model cannot load, a colour-signature heuristic keeps the demo alive.

The state dashboard combines real diagnoses made in the app with a deterministic
simulated history (same approach as the other LOVAIC analytics modules).
"""
from __future__ import annotations

import io
import json
import math
import os
import random
import threading
import time
import uuid
from datetime import datetime, timedelta
from typing import Any

import numpy as np

STORE_DIR = os.path.join(os.path.dirname(os.path.dirname(__file__)), "storage", "agri")
REPORTS_FILE = os.path.join(STORE_DIR, "reports.json")
CLIP_ID = os.getenv("LOVAIC_AGRI_CLIP", "openai/clip-vit-base-patch16")

LABEL_ADVISORY = "दवा का प्रयोग लेबल पर लिखी मात्रा के अनुसार करें; संदेह हो तो नज़दीकी KVK से पुष्टि करें।"

# --------------------------------------------------------------------------
# Agronomy knowledge base (package-of-practice style recommendations).
# `prompts` describe what the symptom looks like in a photo (English, for the
# vision model); `sig` is the colour signature used by the heuristic fallback.
# NOTE: dialect (Marwari) text should be vetted by a native speaker / KVK.
# --------------------------------------------------------------------------
CROPS: dict[str, dict[str, Any]] = {
    "bajra": {"hi": "बाजरा", "mr": "बाजरो", "en": "Pearl millet", "icon": "🌾", "season": "kharif"},
    "sarson": {"hi": "सरसों", "mr": "सरसों", "en": "Mustard", "icon": "🌼", "season": "rabi"},
    "guar": {"hi": "ग्वार", "mr": "ग्वार", "en": "Cluster bean", "icon": "🫘", "season": "kharif"},
    "jeera": {"hi": "जीरा", "mr": "जीरो", "en": "Cumin", "icon": "🌿", "season": "rabi"},
}

from app import agri_en as _en  # noqa: E402  (English advisory content)

DISEASES: list[dict[str, Any]] = [
    # ---------------- Bajra (pearl millet) ----------------
    {
        "id": "bajra_downy_mildew", "crop": "bajra", "type": "disease",
        "hi": "डाउनी मिल्ड्यू (हरित बाली रोग)", "en": "Downy mildew / Green ear",
        "symptoms": "पत्तियाँ पीली-धारीदार हो जाती हैं, निचली सतह पर सफ़ेद रोएँदार फफूँद; बाली पत्तियों जैसी हरी बन जाती है।",
        "remedy": [
            "रोगी पौधों को उखाड़कर नष्ट करें।",
            "मेटालैक्सिल 8% + मैंकोज़ेब 64% WP का 2.5 ग्राम/लीटर पानी में छिड़काव करें।",
            "अगली बुवाई में मेटालैक्सिल 35 SD से 6 ग्राम/किलो बीज उपचार करें।",
        ],
        "product": "metalaxyl_mancozeb",
        "mr": "थारै बाजरै में हरी बाली रो रोग (डाउनी मिल्ड्यू) लाग्यो है। रोगी पौधा उखाड़ नै नष्ट करो, अर मेटालैक्सिल-मैंकोज़ेब दवाई अढाई ग्राम एक लीटर पाणी में मिलायर छिड़काव करो।",
        "prompts": [
            "a pearl millet leaf with yellow streaks and white downy fungal growth",
            "a millet plant with chlorotic yellow striped leaves, downy mildew disease",
            "a millet ear head transformed into green leafy structures, green ear disease",
        ],
        "sig": "yellow",
    },
    {
        "id": "bajra_rust", "crop": "bajra", "type": "disease",
        "hi": "रतुआ (रस्ट)", "en": "Rust",
        "symptoms": "पत्तियों पर छोटे लाल-भूरे उभरे हुए धब्बे (फुंसियाँ) जो छूने पर भूरा पाउडर छोड़ते हैं।",
        "remedy": [
            "मैंकोज़ेब 75% WP का 2 ग्राम/लीटर पानी में छिड़काव करें।",
            "ज़रूरत हो तो 15 दिन बाद दोहराएँ।",
        ],
        "product": "mancozeb",
        "mr": "थारै बाजरै री पत्तियां पर रतुओ लाग्यो है। मैंकोज़ेब दवाई दो ग्राम एक लीटर पाणी में मिलायर छिड़काव करो, पंद्रह दिन पछै फेर करो।",
        "prompts": [
            "a millet leaf covered with small reddish brown rust pustules",
            "orange brown rust spots scattered on a pearl millet leaf",
        ],
        "sig": "rust",
    },
    {
        "id": "bajra_blast", "crop": "bajra", "type": "disease",
        "hi": "ब्लास्ट (झोंका रोग)", "en": "Blast",
        "symptoms": "पत्तियों पर नाव/आँख के आकार के धब्बे — बीच में राख जैसा भूरा, किनारे गहरे भूरे।",
        "remedy": [
            "ट्राइसाइक्लाज़ोल 75% WP का 0.6 ग्राम/लीटर पानी में छिड़काव करें।",
            "खेत में नाइट्रोजन खाद की अधिकता से बचें।",
        ],
        "product": "tricyclazole",
        "mr": "थारै बाजरै में झोंको रोग लाग्यो है। ट्राइसाइक्लाज़ोल दवाई आधो ग्राम सूं थोड़ी बेसी एक लीटर पाणी में मिलायर छिड़काव करो।",
        "prompts": [
            "a millet leaf with grey centered diamond shaped lesions with dark brown margins, blast disease",
            "eye shaped grey lesions on a cereal leaf",
        ],
        "sig": "brown_spots",
    },
    {
        "id": "bajra_ergot", "crop": "bajra", "type": "disease",
        "hi": "अर्गट (चेपा/शहद रोग)", "en": "Ergot",
        "symptoms": "फूल आने पर बाली से शहद जैसी चिपचिपी बूँदें टपकती हैं; बाद में दानों की जगह काले-भूरे स्क्लेरोशिया।",
        "remedy": [
            "प्रभावित बालियाँ तोड़कर नष्ट करें।",
            "फूल आने पर मैंकोज़ेब 2 ग्राम/लीटर का छिड़काव करें।",
            "बीज को 20% नमक के घोल में धोकर तैरते दाने हटाएँ।",
        ],
        "product": "mancozeb",
        "mr": "थारै बाजरै री बाली में अर्गट रोग लाग्यो है। रोगी बाली तोड़ नै नष्ट करो, अर मैंकोज़ेब दवाई दो ग्राम एक लीटर पाणी में मिलायर छिड़काव करो।",
        "prompts": [
            "a pearl millet ear head with sticky honeydew droplets, ergot disease",
            "a millet panicle with dark brown sclerotia replacing grains",
        ],
        "sig": "brown_spots",
    },
    # ---------------- Sarson (mustard) ----------------
    {
        "id": "sarson_alternaria", "crop": "sarson", "type": "disease",
        "hi": "अल्टरनेरिया झुलसा", "en": "Alternaria blight",
        "symptoms": "पत्तियों पर गोल भूरे-काले धब्बे जिनमें छल्ले जैसे घेरे बनते हैं। धब्बे बढ़कर पत्ती सुखा देते हैं।",
        "remedy": [
            "मैंकोज़ेब 75% WP का 2 ग्राम/लीटर पानी में छिड़काव करें।",
            "संक्रमित पत्तियाँ हटाएँ।",
            "10–12 दिन बाद छिड़काव दोहराएँ।",
        ],
        "product": "mancozeb",
        "mr": "थारी सरसों में अल्टरनेरिया झुलसो लाग्यो है। मैंकोज़ेब दवाई नै दो ग्राम एक लीटर पाणी में मिलायर छिड़काव करो, अर दस-बारह दिन पछै फेर करो।",
        "prompts": [
            "a mustard leaf with dark brown circular spots with concentric rings, alternaria blight",
            "brown target-like necrotic spots on a brassica leaf",
            "a mustard leaf with many black brown leaf spots and yellow halo",
        ],
        "sig": "brown_spots",
    },
    {
        "id": "sarson_white_rust", "crop": "sarson", "type": "disease",
        "hi": "सफ़ेद रतुआ (व्हाइट रस्ट)", "en": "White rust",
        "symptoms": "पत्तियों की निचली सतह पर सफ़ेद-क्रीम उभरे फफोले; ऊपरी सतह पर पीले धब्बे। फूल-डंठल मुड़कर फूल जाते हैं।",
        "remedy": [
            "मेटालैक्सिल 8% + मैंकोज़ेब 64% WP का 2.5 ग्राम/लीटर पानी में छिड़काव करें।",
            "15 दिन बाद दोहराएँ।",
        ],
        "product": "metalaxyl_mancozeb",
        "mr": "थारी सरसों में सफेद रतुओ लाग्यो है। मेटालैक्सिल-मैंकोज़ेब दवाई अढाई ग्राम एक लीटर पाणी में मिलायर छिड़काव करो।",
        "prompts": [
            "a mustard leaf with raised white creamy blister pustules, white rust",
            "white chalky pustules on the underside of a brassica leaf",
        ],
        "sig": "white",
    },
    {
        "id": "sarson_powdery_mildew", "crop": "sarson", "type": "disease",
        "hi": "छाछ्या (पाउडरी मिल्ड्यू)", "en": "Powdery mildew",
        "symptoms": "पत्तियों, तनों और फलियों पर सफ़ेद आटे जैसा पाउडर फैल जाता है।",
        "remedy": [
            "घुलनशील गंधक (वेटेबल सल्फर 80%) का 2 ग्राम/लीटर पानी में छिड़काव करें।",
            "15 दिन बाद दोहराएँ।",
        ],
        "product": "sulphur",
        "mr": "थारी सरसों में छाछ्यो रोग लाग्यो है। घुलणआळो गंधक दो ग्राम एक लीटर पाणी में मिलायर छिड़काव करो।",
        "prompts": [
            "a mustard leaf covered with white powdery coating, powdery mildew",
            "white flour-like fungal powder on leaves and pods",
        ],
        "sig": "white",
    },
    {
        "id": "sarson_aphid", "crop": "sarson", "type": "pest",
        "hi": "माहू / चेपा (एफिड)", "en": "Mustard aphid",
        "symptoms": "फूलों, फलियों और कोमल टहनियों पर हल्के हरे-स्लेटी छोटे कीटों के झुंड; पौधा चिपचिपा और कमज़ोर।",
        "remedy": [
            "इमिडाक्लोप्रिड 17.8 SL का 0.25 मि.ली./लीटर पानी में छिड़काव करें।",
            "मधुमक्खियों की सुरक्षा के लिए छिड़काव शाम को करें।",
            "प्रकोप कम हो तो नीम तेल 5 मि.ली./लीटर भी उपयोगी है।",
        ],
        "product": "imidacloprid",
        "mr": "थारी सरसों में मोलो (चेपो) लाग्यो है। इमिडाक्लोप्रिड दवाई पाव मिलीलीटर एक लीटर पाणी में मिलायर सांझ नै छिड़काव करो, ताकि मधुमाख्यां नै नुकसाण नीं होवै।",
        "prompts": [
            "a cluster of many small green grey aphids on mustard flowers and stem",
            "aphid colony infesting a mustard plant inflorescence",
            "tiny insects crowded on a plant stem",
        ],
        "sig": "insects",
    },
    # ---------------- Guar (cluster bean) ----------------
    {
        "id": "guar_bacterial_blight", "crop": "guar", "type": "disease",
        "hi": "जीवाणु झुलसा (बैक्टीरियल ब्लाइट)", "en": "Bacterial blight",
        "symptoms": "पत्तियों पर पानी-सोखे धब्बे जो भूरे-काले होकर V आकार में फैलते हैं; पत्तियाँ झड़ने लगती हैं।",
        "remedy": [
            "स्ट्रेप्टोसाइक्लिन 0.1 ग्राम + कॉपर ऑक्सीक्लोराइड 2.5 ग्राम/लीटर पानी में मिलाकर छिड़काव करें।",
            "अगली बार बीज को स्ट्रेप्टोसाइक्लिन घोल से उपचारित करें।",
        ],
        "product": "copper_streptocycline",
        "mr": "थारै ग्वार में जीवाणु झुलसो लाग्यो है। स्ट्रेप्टोसाइक्लिन अर कॉपर ऑक्सीक्लोराइड दवाई पाणी में मिलायर छिड़काव करो।",
        "prompts": [
            "a cluster bean leaf with water soaked angular brown black lesions, bacterial blight",
            "a legume leaf with V shaped necrotic brown lesions from the margin",
        ],
        "sig": "brown_spots",
    },
    {
        "id": "guar_alternaria", "crop": "guar", "type": "disease",
        "hi": "अल्टरनेरिया पत्ती धब्बा", "en": "Alternaria leaf spot",
        "symptoms": "पत्तियों पर गोल-अनियमित भूरे धब्बे, कई बार छल्लेदार घेरे के साथ।",
        "remedy": [
            "मैंकोज़ेब 75% WP का 2 ग्राम/लीटर पानी में छिड़काव करें।",
            "15 दिन बाद दोहराएँ।",
        ],
        "product": "mancozeb",
        "mr": "थारै ग्वार री पत्तियां पर अल्टरनेरिया धब्बो लाग्यो है। मैंकोज़ेब दवाई दो ग्राम एक लीटर पाणी में मिलायर छिड़काव करो।",
        "prompts": [
            "a cluster bean leaf with round brown leaf spots with concentric rings",
            "brown necrotic spots on a small legume leaflet",
        ],
        "sig": "brown_spots",
    },
    {
        "id": "guar_powdery_mildew", "crop": "guar", "type": "disease",
        "hi": "छाछ्या (पाउडरी मिल्ड्यू)", "en": "Powdery mildew",
        "symptoms": "पत्तियों पर सफ़ेद पाउडर की परत, बाद में पत्तियाँ पीली होकर झड़ती हैं।",
        "remedy": [
            "घुलनशील गंधक (वेटेबल सल्फर 80%) का 2.5 ग्राम/लीटर पानी में छिड़काव करें।",
        ],
        "product": "sulphur",
        "mr": "थारै ग्वार में छाछ्यो रोग लाग्यो है। घुलणआळो गंधक अढाई ग्राम एक लीटर पाणी में मिलायर छिड़काव करो।",
        "prompts": [
            "a cluster bean leaf covered with white powdery fungal coating",
            "white powder on legume leaves, powdery mildew",
        ],
        "sig": "white",
    },
    {
        "id": "guar_jassid", "crop": "guar", "type": "pest",
        "hi": "हरा तेला (जैसिड)", "en": "Leafhopper / Jassid",
        "symptoms": "पत्तियों के किनारे पीले होकर ऊपर की ओर मुड़ जाते हैं; पत्ती की निचली सतह पर छोटे हरे कीट।",
        "remedy": [
            "इमिडाक्लोप्रिड 17.8 SL का 0.25 मि.ली./लीटर पानी में छिड़काव करें।",
            "पीले चिपचिपे ट्रैप लगाएँ।",
        ],
        "product": "imidacloprid",
        "mr": "थारै ग्वार में हरो तेलो लाग्यो है। इमिडाक्लोप्रिड दवाई पाव मिलीलीटर एक लीटर पाणी में मिलायर छिड़काव करो।",
        "prompts": [
            "a legume leaf with yellowing edges curling upwards from leafhopper feeding",
            "small green jassid insects on the underside of a leaf",
        ],
        "sig": "yellow",
    },
    # ---------------- Jeera (cumin) ----------------
    {
        "id": "jeera_blight", "crop": "jeera", "type": "disease",
        "hi": "झुलसा (ब्लाइट)", "en": "Alternaria blight",
        "symptoms": "बादल छाने के बाद पत्तियों-तनों पर बैंगनी-भूरे धब्बे; पौधों के सिरे झुककर सूख जाते हैं।",
        "remedy": [
            "मैंकोज़ेब 75% WP का 2 ग्राम/लीटर पानी में छिड़काव करें।",
            "बादल वाले मौसम में 10 दिन के अंतर पर दोहराएँ।",
        ],
        "product": "mancozeb",
        "mr": "थारै जीरै में झुलसो लाग्यो है। मैंकोज़ेब दवाई दो ग्राम एक लीटर पाणी में मिलायर छिड़काव करो, बादळ होवै तो दस दिन पछै फेर करो।",
        "prompts": [
            "cumin plants with purple brown necrotic spots and drooping blighted tips",
            "thin feathery cumin leaves turning dark brown, blight disease",
        ],
        "sig": "brown_spots",
    },
    {
        "id": "jeera_wilt", "crop": "jeera", "type": "disease",
        "hi": "उखटा (विल्ट)", "en": "Fusarium wilt",
        "symptoms": "खेत में जगह-जगह पौधे मुरझाकर सूख जाते हैं; जड़ें भूरी-काली।",
        "remedy": [
            "प्रभावित पौधे निकाल दें, ज़्यादा सिंचाई से बचें।",
            "कार्बेन्डाज़िम 1 ग्राम/लीटर घोल से जड़ों के पास ड्रेंचिंग करें।",
            "अगली बार ट्राइकोडर्मा 4 ग्राम/किलो से बीज उपचार और फसल चक्र अपनाएँ।",
        ],
        "product": "carbendazim",
        "mr": "थारै जीरै में उखटो रोग लाग्यो है। सूख्योड़ा पौधा काढ़ दो, पाणी कम दो, अर कार्बेन्डाज़िम दवाई एक ग्राम एक लीटर पाणी में घोळ नै जड़ां में दो।",
        "prompts": [
            "wilted drooping dried cumin plants in a field, fusarium wilt",
            "a patch of dead yellow brown wilted seedlings in a crop field",
        ],
        "sig": "wilt",
    },
    {
        "id": "jeera_powdery_mildew", "crop": "jeera", "type": "disease",
        "hi": "छाछ्या (पाउडरी मिल्ड्यू)", "en": "Powdery mildew",
        "symptoms": "पत्तियों और टहनियों पर सफ़ेद पाउडर, पौधे कमज़ोर; दाने छोटे बनते हैं।",
        "remedy": [
            "गंधक चूर्ण 25 किलो/हेक्टेयर भुरकें या वेटेबल सल्फर 2 ग्राम/लीटर का छिड़काव करें।",
        ],
        "product": "sulphur",
        "mr": "थारै जीरै में छाछ्यो रोग लाग्यो है। गंधक रो चूर्ण भुरको या घुलणआळो गंधक दो ग्राम एक लीटर पाणी में मिलायर छिड़काव करो।",
        "prompts": [
            "cumin plant with white powdery coating on thin leaves, powdery mildew",
            "white dusty fungal growth on feathery leaves",
        ],
        "sig": "white",
    },
    {
        "id": "jeera_aphid", "crop": "jeera", "type": "pest",
        "hi": "माहू / चेपा (एफिड)", "en": "Cumin aphid",
        "symptoms": "कोमल टहनियों और फूलों पर छोटे हरे-काले कीटों के झुंड; पौधे चिपचिपे।",
        "remedy": [
            "इमिडाक्लोप्रिड 17.8 SL का 0.25 मि.ली./लीटर पानी में छिड़काव करें (शाम को)।",
            "प्रकोप कम हो तो नीम तेल 5 मि.ली./लीटर।",
        ],
        "product": "imidacloprid",
        "mr": "थारै जीरै में मोलो (चेपो) लाग्यो है। इमिडाक्लोप्रिड दवाई पाव मिलीलीटर एक लीटर पाणी में मिलायर सांझ नै छिड़काव करो।",
        "prompts": [
            "many tiny aphids clustered on cumin flowers and tender shoots",
            "aphid infestation on umbel flowers",
        ],
        "sig": "insects",
    },
]

HEALTHY_PROMPTS = {
    "bajra": ["a healthy green pearl millet leaf", "a healthy pearl millet crop field"],
    "sarson": ["a healthy green mustard leaf", "a healthy flowering yellow mustard field"],
    "guar": ["a healthy green cluster bean plant", "healthy guar plants with green leaves"],
    "jeera": ["healthy green cumin plants with feathery leaves", "a healthy cumin crop"],
}

PLANT_PROMPTS = [
    "a close-up photo of a plant leaf", "a photo of crop plants in a farm field",
    "a photo of a diseased plant leaf", "a photo of insects on a plant", "a photo of a cereal ear head",
]
NON_PLANT_PROMPTS = [
    "a photo of a person's face", "a photo of a room interior", "a photo of a vehicle",
    "a screenshot of text or a document", "a photo of an animal", "a photo of a building",
]

PRODUCTS = {
    "mancozeb": "मैंकोज़ेब 75% WP",
    "metalaxyl_mancozeb": "मेटालैक्सिल + मैंकोज़ेब",
    "tricyclazole": "ट्राइसाइक्लाज़ोल 75% WP",
    "sulphur": "वेटेबल सल्फर 80%",
    "imidacloprid": "इमिडाक्लोप्रिड 17.8 SL",
    "copper_streptocycline": "कॉपर ऑक्सीक्लोराइड + स्ट्रेप्टोसाइक्लिन",
    "carbendazim": "कार्बेन्डाज़िम 50% WP",
}

# District HQ coordinates (approx.) — used for the outbreak map and KVK routing.
DISTRICTS: dict[str, dict[str, Any]] = {
    "Nagaur": {"hi": "नागौर", "lat": 27.20, "lon": 73.73, "crops": {"bajra": 3, "sarson": 3, "guar": 2, "jeera": 3}},
    "Jodhpur": {"hi": "जोधपुर", "lat": 26.24, "lon": 73.02, "crops": {"bajra": 3, "sarson": 1, "guar": 2, "jeera": 3}},
    "Barmer": {"hi": "बाड़मेर", "lat": 25.75, "lon": 71.39, "crops": {"bajra": 4, "sarson": 1, "guar": 3, "jeera": 4}},
    "Jaisalmer": {"hi": "जैसलमेर", "lat": 26.92, "lon": 70.91, "crops": {"bajra": 3, "sarson": 1, "guar": 3, "jeera": 2}},
    "Bikaner": {"hi": "बीकानेर", "lat": 28.02, "lon": 73.31, "crops": {"bajra": 3, "sarson": 2, "guar": 4, "jeera": 1}},
    "Churu": {"hi": "चूरू", "lat": 28.30, "lon": 74.95, "crops": {"bajra": 3, "sarson": 2, "guar": 3, "jeera": 1}},
    "Sri Ganganagar": {"hi": "श्रीगंगानगर", "lat": 29.90, "lon": 73.88, "crops": {"bajra": 1, "sarson": 4, "guar": 2, "jeera": 0}},
    "Hanumangarh": {"hi": "हनुमानगढ़", "lat": 29.58, "lon": 74.32, "crops": {"bajra": 2, "sarson": 4, "guar": 2, "jeera": 0}},
    "Sikar": {"hi": "सीकर", "lat": 27.61, "lon": 75.14, "crops": {"bajra": 3, "sarson": 3, "guar": 1, "jeera": 0}},
    "Jhunjhunu": {"hi": "झुंझुनूं", "lat": 28.13, "lon": 75.40, "crops": {"bajra": 3, "sarson": 3, "guar": 1, "jeera": 0}},
    "Alwar": {"hi": "अलवर", "lat": 27.55, "lon": 76.63, "crops": {"bajra": 3, "sarson": 4, "guar": 0, "jeera": 0}},
    "Bharatpur": {"hi": "भरतपुर", "lat": 27.22, "lon": 77.49, "crops": {"bajra": 2, "sarson": 4, "guar": 0, "jeera": 0}},
    "Jaipur": {"hi": "जयपुर", "lat": 26.91, "lon": 75.79, "crops": {"bajra": 3, "sarson": 3, "guar": 1, "jeera": 0}},
    "Tonk": {"hi": "टोंक", "lat": 26.17, "lon": 75.79, "crops": {"bajra": 2, "sarson": 3, "guar": 1, "jeera": 1}},
    "Ajmer": {"hi": "अजमेर", "lat": 26.45, "lon": 74.64, "crops": {"bajra": 2, "sarson": 2, "guar": 1, "jeera": 2}},
    "Pali": {"hi": "पाली", "lat": 25.77, "lon": 73.32, "crops": {"bajra": 2, "sarson": 1, "guar": 1, "jeera": 3}},
    "Jalore": {"hi": "जालोर", "lat": 25.35, "lon": 72.62, "crops": {"bajra": 2, "sarson": 1, "guar": 1, "jeera": 4}},
}

# Demo input-dealer directory (sample entries — replaced by the state dealer registry).
_DEALER_NAMES = ["श्री बालाजी कृषि सेवा", "किसान कृषि केंद्र", "मरुधर खाद-बीज भंडार", "ग्राम सेवा कृषि सदन"]
_DEALER_EN = {"श्री बालाजी कृषि सेवा": "Shri Balaji Krishi Seva", "किसान कृषि केंद्र": "Kisan Krishi Kendra",
              "मरुधर खाद-बीज भंडार": "Marudhar Seeds & Fertilisers", "ग्राम सेवा कृषि सदन": "Gram Seva Krishi Sadan"}

DISEASE_BY_ID = {d["id"]: d for d in DISEASES}


# --------------------------------------------------------------------------
# Vision model (zero-shot CLIP), loaded lazily, text embeddings cached.
# --------------------------------------------------------------------------
_MODEL: dict[str, Any] = {}
_LOCK = threading.Lock()


def _load():
    if "model" not in _MODEL:
        with _LOCK:
            if "model" not in _MODEL:
                import torch
                from transformers import CLIPModel, CLIPProcessor

                proc = CLIPProcessor.from_pretrained(CLIP_ID)
                model = CLIPModel.from_pretrained(CLIP_ID).eval()

                def embed(texts: list[str]):
                    with torch.no_grad():
                        t = proc(text=texts, return_tensors="pt", padding=True)
                        e = model.get_text_features(**t)
                    return e / e.norm(dim=-1, keepdim=True)

                # One averaged embedding per class.
                classes: dict[str, Any] = {}
                for crop in CROPS:
                    labels, vecs = [], []
                    for d in DISEASES:
                        if d["crop"] == crop:
                            labels.append(d["id"])
                            vecs.append(embed(d["prompts"]).mean(0))
                    labels.append(f"{crop}_healthy")
                    vecs.append(embed(HEALTHY_PROMPTS[crop]).mean(0))
                    m = torch.stack(vecs)
                    classes[crop] = (labels, m / m.norm(dim=-1, keepdim=True))
                gate = embed(PLANT_PROMPTS + NON_PLANT_PROMPTS)
                _MODEL.update(proc=proc, model=model, classes=classes, gate=gate,
                              scale=float(model.logit_scale.exp()))
    return _MODEL


def warmup() -> None:
    """Load the model in the background so the first farmer request is fast."""
    def _w():
        try:
            _load()
            print("[agri] vision model ready", flush=True)
        except Exception as e:  # noqa: BLE001
            print(f"[agri] vision model unavailable, heuristic fallback active: {e}", flush=True)
    threading.Thread(target=_w, daemon=True).start()


# --------------------------------------------------------------------------
# Colour analysis — severity estimate + heuristic fallback signature.
# --------------------------------------------------------------------------
def _colour_stats(img_rgb: np.ndarray) -> dict[str, float]:
    import cv2

    h, w = img_rgb.shape[:2]
    # Focus on the central 80% where the farmer frames the leaf.
    crop = img_rgb[int(h * 0.1): int(h * 0.9), int(w * 0.1): int(w * 0.9)]
    small = cv2.resize(crop, (256, 256))
    hsv = cv2.cvtColor(small, cv2.COLOR_RGB2HSV)
    H, S, V = hsv[..., 0].astype(int), hsv[..., 1].astype(int), hsv[..., 2].astype(int)
    green = (H >= 33) & (H <= 90) & (S > 45) & (V > 40)
    yellow = (H >= 20) & (H < 33) & (S > 80) & (V > 110)
    brown = (((H < 20) | (H > 165)) & (S > 60) & (V > 30) & (V < 170))
    white = (S < 35) & (V > 185)
    dark = (V < 45)
    plant = green | yellow | brown | white
    n = max(int(plant.sum()), 1)
    return {
        "green": float(green.sum() / n), "yellow": float(yellow.sum() / n),
        "brown": float(brown.sum() / n), "white": float(white.sum() / n),
        "dark": float(dark.mean()), "plant_cover": float(plant.mean()),
    }


def _severity(stats: dict[str, float], healthy: bool) -> dict[str, Any]:
    affected = stats["yellow"] + stats["brown"] + stats["white"]
    pct = round(min(affected, 1.0) * 100)
    if healthy:
        return {"level": "none", "hi": "स्वस्थ", "en": "Healthy", "pct": pct}
    if pct < 12:
        return {"level": "low", "hi": "कम", "en": "Low", "pct": pct}
    if pct < 30:
        return {"level": "medium", "hi": "मध्यम", "en": "Medium", "pct": pct}
    return {"level": "high", "hi": "ज़्यादा", "en": "High", "pct": pct}


def _heuristic(crop: str, stats: dict[str, float]) -> list[tuple[str, float]]:
    score = {
        "white": stats["white"] * 3,
        "brown_spots": stats["brown"] * 2.5,
        "rust": stats["brown"] * 1.5 + stats["yellow"] * 0.5,
        "yellow": stats["yellow"] * 2.5,
        "insects": stats["dark"] * 2,
        "wilt": (stats["brown"] + stats["yellow"]) * (1 - stats["green"]),
    }
    cands = [(d["id"], score[d["sig"]]) for d in DISEASES if d["crop"] == crop]
    cands.append((f"{crop}_healthy", stats["green"] * 1.2))
    tot = sum(s for _, s in cands) or 1.0
    return sorted(((k, s / tot) for k, s in cands), key=lambda x: -x[1])


# --------------------------------------------------------------------------
# Storage
# --------------------------------------------------------------------------
_REPORT_LOCK = threading.Lock()


def _read_reports() -> list[dict]:
    try:
        with open(REPORTS_FILE, encoding="utf-8") as f:
            return json.load(f)
    except (FileNotFoundError, json.JSONDecodeError):
        return []


def _write_reports(rows: list[dict]) -> None:
    os.makedirs(STORE_DIR, exist_ok=True)
    tmp = REPORTS_FILE + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(rows, f, ensure_ascii=False)
    os.replace(tmp, REPORTS_FILE)


def image_path(report_id: str) -> str | None:
    safe = "".join(c for c in report_id if c.isalnum())
    p = os.path.join(STORE_DIR, f"{safe}.jpg")
    return p if os.path.exists(p) else None


# --------------------------------------------------------------------------
# Linkage — nearest KVK + dealers stocking the remedy
# --------------------------------------------------------------------------
def _km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    r = 6371.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp, dl = p2 - p1, math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(math.sqrt(a))


def linkage(district: str, lat: float | None, lon: float | None, product: str | None) -> dict:
    home = DISTRICTS.get(district) or DISTRICTS["Nagaur"]
    if lat is None or lon is None:
        lat, lon = home["lat"] + 0.06, home["lon"] + 0.05  # farmer village a few km from HQ
    kvks = sorted(
        ({"name": f"कृषि विज्ञान केंद्र, {d['hi']}", "name_en": f"Krishi Vigyan Kendra, {k}", "district": k,
          "km": round(_km(lat, lon, d["lat"], d["lon"]), 1)} for k, d in DISTRICTS.items()),
        key=lambda x: x["km"],
    )[:2]
    rnd = random.Random(f"{district}-{product}")
    dealers = []
    for i, name in enumerate(rnd.sample(_DEALER_NAMES, 3)):
        stocks = product is not None and (i == 0 or rnd.random() > 0.5)
        dealers.append({
            "name": name, "name_en": _DEALER_EN.get(name, name), "km": round(1.5 + i * 2.1 + rnd.random() * 1.5, 1),
            "in_stock": stocks, "product": PRODUCTS.get(product or "", ""),
            "product_en": _en.PRODUCTS_EN.get(product or "", ""),
        })
    return {"kvk": kvks, "dealers": dealers, "sample_directory": True}


# --------------------------------------------------------------------------
# Diagnose
# --------------------------------------------------------------------------
def _label_info(label: str) -> dict:
    if label.endswith("_healthy"):
        return {"id": label, "hi": "स्वस्थ फ़सल", "en": "Healthy", "type": "healthy"}
    d = DISEASE_BY_ID[label]
    return {"id": label, "hi": d["hi"], "en": d["en"], "type": d["type"]}


def _disease_payload(d: dict) -> dict:
    from app.agri_en import DISEASE_EN

    en = DISEASE_EN.get(d["id"], {})
    out = {k: d[k] for k in ("id", "type", "hi", "en", "symptoms", "remedy", "product")}
    out["symptoms_en"] = en.get("symptoms", "")
    out["remedy_en"] = en.get("remedy", [])
    return out


def diagnose(image_bytes: bytes, crop: str, district: str = "Nagaur",
             lat: float | None = None, lon: float | None = None) -> dict:
    from PIL import Image

    t0 = time.time()
    crop = crop if crop in CROPS else "sarson"
    img = Image.open(io.BytesIO(image_bytes)).convert("RGB")
    img.thumbnail((1024, 1024))
    stats = _colour_stats(np.asarray(img))

    engine, is_plant, ranked = "heuristic", True, None
    try:
        import torch

        m = _load()
        with torch.no_grad():
            px = m["proc"](images=img, return_tensors="pt")
            v = m["model"].get_image_features(**px)
            v = v / v.norm(dim=-1, keepdim=True)
            gate = (m["scale"] * v @ m["gate"].T).softmax(-1)[0]
            is_plant = float(gate[: len(PLANT_PROMPTS)].sum()) >= 0.5
            labels, mat = m["classes"][crop]
            probs = (m["scale"] * v @ mat.T).softmax(-1)[0].tolist()
        ranked = sorted(zip(labels, probs), key=lambda x: -x[1])
        engine = "LOVAIC Agri-Vision (zero-shot ViT-B/16)"
    except Exception as e:  # noqa: BLE001
        print(f"[agri] model path failed, using heuristic: {e}", flush=True)
        ranked = _heuristic(crop, stats)
        is_plant = stats["plant_cover"] > 0.25

    top_label, top_p = ranked[0]
    healthy = top_label.endswith("_healthy")
    rid = uuid.uuid4().hex[:12]
    result: dict[str, Any] = {
        "id": rid,
        "crop": {"id": crop, **CROPS[crop]},
        "is_plant": is_plant,
        "top": [{**_label_info(k), "prob": round(p, 4)} for k, p in ranked[:3]],
        "confidence": round(top_p, 4),
        "severity": _severity(stats, healthy),
        "engine": engine,
        "latency_ms": int((time.time() - t0) * 1000),
        "colour": {k: round(v, 3) for k, v in stats.items()},
    }

    if not is_plant:
        result.update(
            status="retake",
            message_en=_en.MSG_RETAKE,
            message_hi="फोटो में फ़सल की पत्ती साफ़ नहीं दिख रही। कृपया रोगी पत्ती को पास से, रोशनी में दोबारा खींचें।",
            speech_mr="फोटू में पत्ती साफ कोनी दीखै। रोगी पत्ती नै नजीक सूं, उजाळै में फेर खींचो।",
        )
        return result

    if healthy:
        result.update(
            status="healthy",
            disease=None,
            message_hi=f"आपकी {CROPS[crop]['hi']} की फ़सल स्वस्थ दिख रही है। नियमित निगरानी करते रहें।",
            message_en=f"Your {CROPS[crop]['en'].lower()} crop looks healthy. Keep monitoring regularly.",
            speech_en=f"Your {CROPS[crop]['en'].lower()} crop looks healthy. Keep monitoring regularly.",
            speech_mr=f"थारी {CROPS[crop]['mr']} री फसल चोखी दीखै है। ध्यान राखता रहो।",
            linkage=linkage(district, lat, lon, None),
        )
    else:
        d = DISEASE_BY_ID[top_label]
        low_conf = top_p < 0.45
        result.update(
            status="diagnosed",
            low_confidence=low_conf,
            disease=_disease_payload(d),
            product_hi=PRODUCTS.get(d["product"]),
            product_en=_en.PRODUCTS_EN.get(d["product"]),
            advisory=LABEL_ADVISORY,
            advisory_en=_en.ADVISORY_EN,
            speech_en=f"Your {CROPS[crop]['en'].lower()} crop likely has {d['en'].lower()}. "
                      + " ".join(_en.DISEASE_EN.get(d["id"], {}).get("remedy", [])[:2]),
            speech_hi=f"आपकी {CROPS[crop]['hi']} में {d['hi']} की संभावना है। " + " ".join(d["remedy"][:2]),
            speech_mr=d["mr"],
            linkage=linkage(district, lat, lon, d["product"]),
        )
        if low_conf:
            result["message_hi"] = "पहचान पक्की नहीं है — KVK विशेषज्ञ से पुष्टि करवाएँ।"
            result["message_en"] = _en.MSG_LOW_CONF

    # Persist the report (image + metadata) for the state dashboard & retraining.
    try:
        os.makedirs(STORE_DIR, exist_ok=True)
        thumb = img.copy()
        thumb.thumbnail((480, 480))
        thumb.save(os.path.join(STORE_DIR, f"{rid}.jpg"), "JPEG", quality=82)
        with _REPORT_LOCK:
            rows = _read_reports()
            rows.append({
                "id": rid, "ts": datetime.now().isoformat(timespec="seconds"),
                "crop": crop, "label": top_label, "conf": round(top_p, 4),
                "severity": result["severity"]["level"], "district": district if district in DISTRICTS else "Nagaur",
                "feedback": None, "expert": None,
            })
            _write_reports(rows[-2000:])
    except Exception as e:  # noqa: BLE001
        print(f"[agri] could not save report: {e}", flush=True)
    return result


def feedback(report_id: str, correct: bool, correct_label: str | None = None) -> dict:
    with _REPORT_LOCK:
        rows = _read_reports()
        for r in rows:
            if r["id"] == report_id:
                r["feedback"] = "correct" if correct else "wrong"
                if correct_label and (correct_label in DISEASE_BY_ID or correct_label.endswith("_healthy")):
                    r["corrected_label"] = correct_label
                _write_reports(rows)
                return {"ok": True, "queued_for_retraining": True}
    return {"ok": False}


# --------------------------------------------------------------------------
# Voice question → symptom matching (Hindi / Marwari keywords)
# --------------------------------------------------------------------------
_CROP_WORDS = {
    "bajra": ["बाजरा", "बाजरो", "बाजरे", "बाजरै", "bajra", "millet"],
    "sarson": ["सरसों", "सरसो", "सरसूं", "sarson", "mustard"],
    "guar": ["ग्वार", "guar"],
    "jeera": ["जीरा", "जीरो", "जीरे", "जीरै", "jeera", "cumin"],
}
_SYMPTOM_WORDS = {
    "brown_spots": ["धब्बे", "धब्बा", "दाग", "काले", "भूरे", "छल्ले", "झुलस", "spot", "brown", "black"],
    "white": ["सफ़ेद", "सफेद", "पाउडर", "आटा", "छाछ", "फफोले", "white", "powder"],
    "yellow": ["पीली", "पीले", "पीला", "धारी", "मुड़", "yellow"],
    "rust": ["रतुआ", "लाल", "जंग", "rust"],
    "insects": ["कीड़े", "कीड़ा", "कीट", "माहू", "मोलो", "चेपा", "चेपो", "तेला", "aphid", "insect"],
    "wilt": ["मुरझा", "सूख", "उखटा", "उखटो", "wilt", "dry"],
}


def ask(question: str, crop: str | None = None) -> dict:
    q = question.lower()
    if not crop or crop not in CROPS:
        crop = next((c for c, ws in _CROP_WORDS.items() if any(w in q for w in ws)), "sarson")
    sig_scores = {s: sum(1 for w in ws + _en.SYMPTOM_WORDS_EN.get(s, []) if w in q) for s, ws in _SYMPTOM_WORDS.items()}
    best_sig = max(sig_scores, key=lambda k: sig_scores[k])
    if sig_scores[best_sig] == 0:
        return {
            "crop": crop, "match": None,
            "answer_en": _en.ASK_UNCLEAR,
            "answer_hi": "कृपया बताएँ पत्ती पर क्या दिख रहा है — धब्बे, सफ़ेद पाउडर, पीलापन, कीड़े या पौधा मुरझा रहा है? या पत्ती की फोटो खींचें।",
            "speech_mr": "पत्ती पर कांई दीखै — धब्बा, सफेद पाउडर, पीळापण, कीड़ा या पौधो मुरझावै? या पत्ती री फोटू खींचो।",
        }
    cands = [d for d in DISEASES if d["crop"] == crop and d["sig"] == best_sig]
    if not cands:
        cands = [d for d in DISEASES if d["crop"] == crop]
    # Break ties between same-signature diseases by overlap with their symptom text.
    words = [w for w in q.split() if len(w) > 2]
    d = max(cands, key=lambda c: sum(w in (c["symptoms"] + c["hi"] + _en.DISEASE_EN.get(c["id"], {}).get("symptoms", "")
                                         + c["en"]).lower() for w in words))
    return {
        "crop": crop, "match": _disease_payload(d),
        "answer_en": f"From the symptoms, your {CROPS[crop]['en'].lower()} likely has {d['en'].lower()}. "
                     "Take a photo of the leaf to confirm.",
        "answer_hi": f"लक्षणों से {CROPS[crop]['hi']} में {d['hi']} लगता है। पक्का करने के लिए पत्ती की फोटो खींचें।",
        "speech_mr": d["mr"] + " पक्को करण सारू पत्ती री फोटू खींचो।",
    }


# --------------------------------------------------------------------------
# State dashboard — simulated history (deterministic) + real app reports
# --------------------------------------------------------------------------
def _seasonal_weight(d: dict, day: datetime) -> float:
    """Rabi crops (mustard, cumin) peak Nov–Feb; kharif (bajra, guar) Jul–Oct."""
    m = day.month
    rabi = m in (11, 12, 1, 2, 3)
    w = 1.0 if (CROPS[d["crop"]]["season"] == "rabi") == rabi else 0.08
    if d["id"] in ("sarson_alternaria", "sarson_aphid", "jeera_blight"):
        w *= 1.8 if rabi else 1
    return w


def _simulated(days: int = 30) -> list[dict]:
    today = datetime.now().replace(hour=12, minute=0, second=0, microsecond=0)
    rnd = random.Random(int(today.strftime("%Y%m%d")))
    rows = []
    for back in range(days, -1, -1):
        day = today - timedelta(days=back)
        for dist, info in DISTRICTS.items():
            for d in DISEASES:
                base = info["crops"].get(d["crop"], 0) * _seasonal_weight(d, day) * 0.55
                # Scripted outbreaks so the alert engine has something real to find.
                if back <= 3 and dist == "Nagaur" and d["id"] == "sarson_alternaria":
                    base *= 3.2
                if back <= 4 and dist == "Jalore" and d["id"] == "jeera_blight":
                    base *= 2.8
                if back <= 2 and dist == "Sri Ganganagar" and d["id"] == "sarson_aphid":
                    base *= 2.5
                n = int(base + rnd.random() * base)
                for _ in range(n):
                    conf = 0.55 + rnd.random() * 0.42
                    fb = rnd.random()
                    rows.append({
                        "ts": (day + timedelta(minutes=rnd.randint(-300, 300))).isoformat(timespec="seconds"),
                        "crop": d["crop"], "label": d["id"], "conf": round(conf, 3),
                        "severity": rnd.choice(["low", "medium", "medium", "high"]), "district": dist,
                        "feedback": None if fb < 0.55 else ("correct" if fb < 0.95 else "wrong"),
                        "sim": True,
                    })
    return rows


def dashboard() -> dict:
    real = _read_reports()
    rows = _simulated() + real
    now = datetime.now()

    def age_days(r: dict) -> float:
        return (now - datetime.fromisoformat(r["ts"])).total_seconds() / 86400

    week = [r for r in rows if age_days(r) <= 7]
    prev_week = [r for r in rows if 7 < age_days(r) <= 14]
    fb = [r for r in rows if r.get("feedback")]
    acc = round(100 * sum(r["feedback"] == "correct" for r in fb) / max(len(fb), 1), 1)

    # District × disease outbreak detection: last 3 days vs prior 7-day baseline.
    alerts = []
    for dist in DISTRICTS:
        for d in DISEASES:
            recent = sum(1 for r in rows if r["district"] == dist and r["label"] == d["id"] and age_days(r) <= 3)
            base = sum(1 for r in rows if r["district"] == dist and r["label"] == d["id"] and 3 < age_days(r) <= 10)
            daily_recent, daily_base = recent / 3, max(base / 7, 0.5)
            ratio = daily_recent / daily_base
            if recent >= 12 and ratio >= 1.8:
                alerts.append({
                    "district": dist, "district_hi": DISTRICTS[dist]["hi"], "disease": d["id"],
                    "disease_hi": d["hi"], "disease_en": d["en"], "crop_hi": CROPS[d["crop"]]["hi"],
                    "reports_3d": recent, "ratio": round(ratio, 1),
                    "severity": "critical" if ratio >= 3 else "high",
                    "action": f"Issue SMS/IVR advisory to {CROPS[d['crop']]['en'].lower()} farmers in {dist}; "
                              f"alert KVK {dist} and pre-position {_en.PRODUCTS_EN.get(d['product'], d['product'])} with dealers.",
                })
    alerts.sort(key=lambda a: -a["ratio"])

    by_district = []
    for dist, info in DISTRICTS.items():
        rs = [r for r in week if r["district"] == dist]
        top = {}
        for r in rs:
            top[r["label"]] = top.get(r["label"], 0) + 1
        lead = max(top, key=lambda k: top[k]) if top else None
        by_district.append({
            "district": dist, "hi": info["hi"], "lat": info["lat"], "lon": info["lon"], "reports": len(rs),
            "top": DISEASE_BY_ID[lead]["en"] if lead in DISEASE_BY_ID else "Healthy",
            "alert": any(a["district"] == dist for a in alerts),
        })

    breakdown: dict[str, int] = {}
    for r in week:
        if r["label"] in DISEASE_BY_ID:
            d = DISEASE_BY_ID[r["label"]]
            key = f"{CROPS[d['crop']]['en']} · {d['en']}"
            breakdown[key] = breakdown.get(key, 0) + 1
    breakdown_list = sorted(({"name": k, "value": v} for k, v in breakdown.items()), key=lambda x: -x["value"])[:8]

    trend = {"name": "Diagnoses per day", "hours": [], "values": []}
    for back in range(13, -1, -1):
        day = (now - timedelta(days=back)).date()
        trend["hours"].append(day.strftime("%d %b"))
        trend["values"].append(sum(1 for r in rows if datetime.fromisoformat(r["ts"]).date() == day))

    recent = []
    for r in sorted(real, key=lambda r: r["ts"], reverse=True)[:8]:
        info = _label_info(r["label"]) if (r["label"] in DISEASE_BY_ID or r["label"].endswith("_healthy")) else {"hi": r["label"], "en": r["label"]}
        recent.append({**r, "label_hi": info["hi"], "label_en": info["en"], "crop_hi": CROPS[r["crop"]]["hi"]})

    def pct(a: int, b: int) -> float:
        return round(100 * (a - b) / max(b, 1), 1)

    farmers = int(len(week) * 0.82)
    return {
        "kpis": [
            {"label": "Diagnoses (7 days)", "value": f"{len(week):,}", "unit": "", "delta": pct(len(week), len(prev_week))},
            {"label": "Farmers reached", "value": f"{farmers:,}", "unit": "", "delta": pct(farmers, int(len(prev_week) * 0.82))},
            {"label": "Outbreak alerts", "value": str(len(alerts)), "unit": "", "delta": 0},
            {"label": "Farmer-confirmed accuracy", "value": f"{acc}", "unit": "%", "delta": 0},
        ],
        "alerts": alerts[:6],
        "districts": by_district,
        "breakdown": breakdown_list,
        "trend": trend,
        "recent": recent,
        "feedback_pool": len(fb),
        "real_reports": len(real),
        "simulated": True,
    }


def meta() -> dict:
    return {
        "crops": [{"id": k, **v} for k, v in CROPS.items()],
        "diseases": [{k: d[k] for k in ("id", "crop", "type", "hi", "en")} for d in DISEASES],
        "districts": [{"id": k, "hi": v["hi"]} for k, v in DISTRICTS.items()],
        "engine": CLIP_ID,
    }
