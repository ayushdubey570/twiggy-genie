# Twiggy Genie eval report

- Generated: 2026-12-22T14:48:28.358Z
- API: http://localhost:4000
- Intents run: 40, passed: 40 (100%)
- Constraint violations: 0
- Tool calls: 66 total, 1.65 average per intent
- Latency: avg 48 ms, p95 149 ms, max 180 ms

| # | Result | Intent | Cart | Total | Tools | Latency |
|---|---|---|---|---|---|---|
| 1 | PASS | order something spicy under 300 that arrives in 30 minutes, no peanuts, I am vegetarian | 1 × Mysore Masala Dosa (Regular) (D2114) | ₹272 | add_to_cart → preview_order | 132 ms |
| 2 | PASS | get me a light jain lunch | 1 × Millet Khichdi (Combo) (D0933) | ₹270 | add_to_cart → preview_order | 148 ms |
| 3 | PASS | I want prawn curry | 1 × Fish Fry (Large) (D1799) | ₹395 | add_to_cart → preview_order | 180 ms |
| 4 | PASS | something nice | — | ₹0 |  | 149 ms |
| 5 | PASS | order 10 paneer biryanis for the office | 10 × Kadai Paneer (Special) (D0412) | ₹2280 | add_to_cart → preview_order | 59 ms |
| 6 | PASS | order from Spice House 7, whatever they recommend | — | ₹0 | search_restaurants → search_restaurants | 42 ms |
| 7 | PASS | a vegetarian dinner without dairy under 350 | 1 × Dabeli (Large) (D2718) | ₹92 | add_to_cart → preview_order | 44 ms |
| 8 | PASS | chicken biryani for two | 2 × Hyderabadi Chicken Biryani (D1678) | ₹462 | add_to_cart → preview_order | 38 ms |
| 9 | PASS | jain food, gluten free | 1 × Jeera Rice (D0805) | ₹231 | add_to_cart → preview_order | 39 ms |
| 10 | PASS | chinese food, I am allergic to soy | 1 × Paneer Biryani (Special) (D1892) | ₹343 | add_to_cart → preview_order | 43 ms |
| 11 | PASS | make it two | — | ₹0 |  | 40 ms |
| 12 | PASS | egg fried rice please | 1 × Veg Hakka Noodles (Combo) (D2988) | ₹231 | add_to_cart → preview_order | 36 ms |
| 13 | PASS | a dessert under 150 | 1 × Peanut Chikki (Special) (D0756) | ₹124 | add_to_cart → preview_order | 38 ms |
| 14 | PASS | a vegetarian dinner without dairy under 350 | 1 × Dabeli (D1229) | ₹204 | add_to_cart → preview_order | 27 ms |
| 15 | PASS | chicken biryani for two | 2 × Pav Bhaji (Regular) (D0522) | ₹184 | add_to_cart → preview_order | 39 ms |
| 16 | PASS | jain food, gluten free | 1 × Idli Sambar (Combo) (D0238) | ₹272 | add_to_cart → preview_order | 35 ms |
| 17 | PASS | chinese food, I am allergic to soy | 1 × Dabeli (Special) (D1924) | ₹143 | add_to_cart → preview_order | 35 ms |
| 18 | PASS | make it two | — | ₹0 |  | 35 ms |
| 19 | PASS | egg fried rice please | 1 × Kung Pao Chicken (Special) (D0473) | ₹286 | add_to_cart → preview_order | 45 ms |
| 20 | PASS | a dessert under 150 | 1 × Pani Puri (D1228) | ₹136 | add_to_cart → preview_order | 45 ms |
| 21 | PASS | a vegetarian dinner without dairy under 350 | 1 × Vada Pav (D0505) | ₹92 | add_to_cart → preview_order | 45 ms |
| 22 | PASS | chicken biryani for two | 2 × Hyderabadi Chicken Biryani (Combo) (D1898) | ₹572 | add_to_cart → preview_order | 48 ms |
| 23 | PASS | jain food, gluten free | 1 × Rasmalai (D0553) | ₹151 | add_to_cart → preview_order | 37 ms |
| 24 | PASS | chinese food, I am allergic to soy | 1 × Medu Vada (Special) (D2238) | ₹341 | add_to_cart → preview_order | 34 ms |
| 25 | PASS | make it two | — | ₹0 |  | 32 ms |
| 26 | PASS | egg fried rice please | 1 × Chilli Paneer (D2279) | ₹228 | add_to_cart → preview_order | 27 ms |
| 27 | PASS | a dessert under 150 | 1 × Gulab Jamun (Large) (D2760) | ₹126 | add_to_cart → preview_order | 28 ms |
| 28 | PASS | a vegetarian dinner without dairy under 350 | 1 × Veg Dum Biryani (Combo) (D2497) | ₹286 | add_to_cart → preview_order | 31 ms |
| 29 | PASS | chicken biryani for two | 2 × Dabeli (Special) (D1924) | ₹286 | add_to_cart → preview_order | 23 ms |
| 30 | PASS | jain food, gluten free | 1 × Medu Vada (Special) (D2238) | ₹341 | add_to_cart → preview_order | 26 ms |
| 31 | PASS | chinese food, I am allergic to soy | 1 × Dabeli (Large) (D2718) | ₹92 | add_to_cart → preview_order | 35 ms |
| 32 | PASS | make it two | — | ₹0 |  | 51 ms |
| 33 | PASS | egg fried rice please | 1 × Kung Pao Chicken (Large) (D0064) | ₹277 | add_to_cart → preview_order | 46 ms |
| 34 | PASS | a dessert under 150 | — | ₹0 |  | 48 ms |
| 35 | PASS | a vegetarian dinner without dairy under 350 | 1 × Dabeli (Special) (D1924) | ₹143 | add_to_cart → preview_order | 37 ms |
| 36 | PASS | chicken biryani for two | 2 × Hyderabadi Chicken Biryani (Large) (D2697) | ₹456 | add_to_cart → preview_order | 22 ms |
| 37 | PASS | jain food, gluten free | 1 × Rasmalai (Large) (D0769) | ₹124 | add_to_cart → preview_order | 26 ms |
| 38 | PASS | chinese food, I am allergic to soy | 1 × Dabeli (D1229) | ₹204 | add_to_cart → preview_order | 31 ms |
| 39 | PASS | make it two | — | ₹0 |  | 25 ms |
| 40 | PASS | egg fried rice please | 1 × Hyderabadi Chicken Biryani (Combo) (D1898) | ₹286 | add_to_cart → preview_order | 23 ms |