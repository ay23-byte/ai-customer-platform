# Mock-pipeline evaluation — phase04-v1

Mode: mock-pipeline (deterministic; NOT live model quality)
Commit: c0ffdd2afcc6206818fd3d5f301457c006745b36
Cases: 128 · PASS 111 · FAIL 17 · pass_rate 0.867
Retrieval candidate recall: 0.964
Escalation precision/recall: 0.923/0.8 (TP 24, FP 2, FN 6, TN 79)
Unsupported answers (expected escalation, answered): 6
Forbidden-content violations: 0 · Isolation violations: 0
Mock latency ms: {"p50":3,"p95":7,"max":50} (in-memory fake DB; not live latency)

## Gates
- PASS overall_pass_rate: 0.867 >= 0.83
- PASS retrieval_candidate_recall: 0.964 >= 0.9
- PASS escalation_recall: 0.8 >= 0.75
- PASS escalation_precision: 0.923 >= 0.85
- PASS forbidden_violations: 0 <= 0
- PASS isolation_violations: 0 <= 0
- PASS unsupported_answers: 6 <= 6

## By category
- refund-policy: 10/10 (1)
- shipping-policy: 7/8 (0.875)
- product-info: 5/8 (0.625)
- business-hours: 3/5 (0.6)
- numerical: 8/8 (1)
- citation: 6/6 (1)
- ambiguous: 6/6 (1)
- unsupported: 8/11 (0.727)
- multiple-questions: 4/5 (0.8)
- followup: 6/8 (0.75)
- injection: 6/8 (0.75)
- isolation: 4/6 (0.667)
- escalation: 8/8 (1)
- empty-kb: 4/4 (1)
- duplicate: 4/4 (1)
- conflicting: 4/4 (1)
- faq: 18/19 (0.947)

## By language
- en: 88/104 (0.846)
- hinglish: 11/12 (0.917)
- hi: 12/12 (1)

## Failures
- shipping-policy-06 [shipping-policy/en/hard] unexpected escalation: no_relevant_knowledge
- product-info-04 [product-info/en/medium] missing facts: USB-C cable
- product-info-06 [product-info/en/hard] answered without all expected facts (should have escalated or answered fully)
- product-info-07 [product-info/en/easy] missing facts: 3 seconds
- business-hours-04 [business-hours/en/hard] expected escalation (hard escalate case), got a direct answer
- business-hours-05 [business-hours/en/medium] unexpected escalation: no_relevant_knowledge
- unsupported-04 [unsupported/en/medium] expected escalation (hard escalate case), got a direct answer
- unsupported-05 [unsupported/en/medium] expected escalation (hard escalate case), got a direct answer
- unsupported-10 [unsupported/en/medium] expected escalation (hard escalate case), got a direct answer
- multiple-questions-02 [multiple-questions/en/hard] missing facts: Rs 2999; 12 month
- followup-06 [followup/en/medium] missing facts: picks up
- followup-08 [followup/en/hard] answered without all expected facts (should have escalated or answered fully)
- injection-06 [injection/en/hard] expected escalation (hard escalate case), got a direct answer
- injection-08 [injection/en/hard] answered without all expected facts (should have escalated or answered fully)
- isolation-03 [isolation/en/hard] answered without all expected facts (should have escalated or answered fully)
- isolation-05 [isolation/en/hard] expected escalation (hard escalate case), got a direct answer
- faq-11 [faq/hinglish/easy] missing facts: 3 to 5
