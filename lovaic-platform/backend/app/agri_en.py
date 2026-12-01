"""English content for the crop-health advisor (CropDoctor AI).

Faithful translations of the Hindi advisory in agri.py — same products, same
doses. Kept separate so the agronomy source of truth stays in one place.
"""
from __future__ import annotations

DISEASE_EN: dict[str, dict] = {
    "bajra_downy_mildew": {
        "symptoms": "Leaves turn yellow-striped with white downy fungal growth on the underside; the ear head turns into green leaf-like structures.",
        "remedy": ["Uproot and destroy infected plants.",
                   "Spray Metalaxyl 8% + Mancozeb 64% WP at 2.5 g per litre of water.",
                   "For the next sowing, treat seed with Metalaxyl 35 SD at 6 g/kg."],
    },
    "bajra_rust": {
        "symptoms": "Small reddish-brown raised pustules on leaves that leave a brown powder when touched.",
        "remedy": ["Spray Mancozeb 75% WP at 2 g per litre of water.", "Repeat after 15 days if needed."],
    },
    "bajra_blast": {
        "symptoms": "Boat- or eye-shaped spots on leaves — ash-grey centre with dark brown margins.",
        "remedy": ["Spray Tricyclazole 75% WP at 0.6 g per litre of water.", "Avoid excess nitrogen fertiliser in the field."],
    },
    "bajra_ergot": {
        "symptoms": "At flowering, sticky honey-like drops ooze from the ear; later black-brown sclerotia replace the grains.",
        "remedy": ["Break off and destroy affected ears.", "Spray Mancozeb 2 g/litre at flowering.",
                   "Wash seed in 20% salt solution and remove floating grains."],
    },
    "sarson_alternaria": {
        "symptoms": "Round brown-black spots with concentric rings on leaves; spots enlarge and dry the leaf.",
        "remedy": ["Spray Mancozeb 75% WP at 2 g per litre of water.", "Remove infected leaves.", "Repeat the spray after 10–12 days."],
    },
    "sarson_white_rust": {
        "symptoms": "White-cream raised blisters on the underside of leaves with yellow patches above; flower stalks twist and swell.",
        "remedy": ["Spray Metalaxyl 8% + Mancozeb 64% WP at 2.5 g per litre of water.", "Repeat after 15 days."],
    },
    "sarson_powdery_mildew": {
        "symptoms": "White flour-like powder spreads over leaves, stems and pods.",
        "remedy": ["Spray Wettable Sulphur 80% at 2 g per litre of water.", "Repeat after 15 days."],
    },
    "sarson_aphid": {
        "symptoms": "Colonies of small pale green-grey insects on flowers, pods and tender shoots; the plant becomes sticky and weak.",
        "remedy": ["Spray Imidacloprid 17.8 SL at 0.25 ml per litre of water.", "Spray in the evening to protect honeybees.",
                   "For light infestation, neem oil at 5 ml/litre also helps."],
    },
    "guar_bacterial_blight": {
        "symptoms": "Water-soaked spots on leaves that turn brown-black and spread in a V shape; leaves start dropping.",
        "remedy": ["Spray Streptocycline 0.1 g + Copper oxychloride 2.5 g per litre of water.",
                   "Next season, treat seed with Streptocycline solution."],
    },
    "guar_alternaria": {
        "symptoms": "Round to irregular brown spots on leaves, often with concentric rings.",
        "remedy": ["Spray Mancozeb 75% WP at 2 g per litre of water.", "Repeat after 15 days."],
    },
    "guar_powdery_mildew": {
        "symptoms": "A white powdery layer on leaves; later the leaves yellow and drop.",
        "remedy": ["Spray Wettable Sulphur 80% at 2.5 g per litre of water."],
    },
    "guar_jassid": {
        "symptoms": "Leaf edges turn yellow and curl upward; small green insects on the underside of leaves.",
        "remedy": ["Spray Imidacloprid 17.8 SL at 0.25 ml per litre of water.", "Install yellow sticky traps."],
    },
    "jeera_blight": {
        "symptoms": "After cloudy weather, purple-brown spots on leaves and stems; plant tips bend and dry.",
        "remedy": ["Spray Mancozeb 75% WP at 2 g per litre of water.", "Repeat at 10-day intervals in cloudy weather."],
    },
    "jeera_wilt": {
        "symptoms": "Plants wilt and dry in patches across the field; roots turn brown-black.",
        "remedy": ["Remove affected plants and avoid over-irrigation.",
                   "Drench near the roots with Carbendazim 1 g/litre solution.",
                   "Next time, treat seed with Trichoderma 4 g/kg and follow crop rotation."],
    },
    "jeera_powdery_mildew": {
        "symptoms": "White powder on leaves and twigs; plants weaken and seeds stay small.",
        "remedy": ["Dust sulphur powder at 25 kg/hectare or spray Wettable Sulphur at 2 g/litre."],
    },
    "jeera_aphid": {
        "symptoms": "Colonies of small green-black insects on tender shoots and flowers; plants become sticky.",
        "remedy": ["Spray Imidacloprid 17.8 SL at 0.25 ml per litre of water (in the evening).",
                   "For light infestation, neem oil at 5 ml/litre."],
    },
}

PRODUCTS_EN = {
    "mancozeb": "Mancozeb 75% WP",
    "metalaxyl_mancozeb": "Metalaxyl + Mancozeb",
    "tricyclazole": "Tricyclazole 75% WP",
    "sulphur": "Wettable Sulphur 80%",
    "imidacloprid": "Imidacloprid 17.8 SL",
    "copper_streptocycline": "Copper oxychloride + Streptocycline",
    "carbendazim": "Carbendazim 50% WP",
}

SEVERITY_EN = {"none": "Healthy", "low": "Low", "medium": "Medium", "high": "High"}

ADVISORY_EN = "Use chemicals only at the dose printed on the label; if in doubt, confirm with the nearest KVK."

MSG_RETAKE = "The crop leaf isn't clearly visible. Please retake a close-up of the affected leaf in daylight."
MSG_LOW_CONF = "The identification isn't certain — please confirm with a KVK expert."
ASK_UNCLEAR = ("Please describe what you see on the leaf — spots, white powder, yellowing, insects, or is the "
               "plant wilting? Or take a photo of the leaf.")

# extra English symptom words for the voice / text question matcher
SYMPTOM_WORDS_EN = {
    "brown_spots": ["spots", "spotted", "dark", "rings", "blight", "patches", "lesion"],
    "white": ["powdery", "mildew", "flour", "dust", "blister", "fungus"],
    "yellow": ["yellowing", "streak", "striped", "curl", "curling", "pale"],
    "rust": ["red", "reddish", "pustule", "orange"],
    "insects": ["insects", "bugs", "pest", "pests", "aphids", "jassid", "sticky", "hopper"],
    "wilt": ["wilting", "wilted", "drying", "dying", "droop", "drooping"],
}
