# PHASE 13 - REPLICATION PAIRING REPORT

## 1. FROZEN BASELINE

Fasi 1-12 preservate. Baseline Phase 12: 95 suite / 1,124 test; 213 file acquisiti prima delle modifiche Phase 13. Confronto SHA256: 210 identici e tre soli adapter modificati additivamente. Due nuove suite / 46 test portano il totale a 97 / 1,170.

Evidenze machine-readable: [PHASE_13_EVIDENCE_LEDGER.json](PHASE_13_EVIDENCE_LEDGER.json). Le modifiche ereditate del worktree non sono state ripristinate, riattribuite o committate.

## 2. REPLICATION IDENTITY SEMANTICS

Il contratto frozen assegna experimentId, blockId e replicateId indipendenti a ogni singleton; treatmentOrder vale 1. Non definiva una relazione cross-treatment. Il test di indipendenza singleton resta invariato.

L'utente ha autorizzato esplicitamente una **nuova convenzione Phase 13**, non una reinterpretazione retroattiva: due esecuzioni intenzionalmente correlate ricevono la stessa tripla experiment/block/replicate e ordini distinti **prima dell'esecuzione**, tramite il costruttore FSM pubblico. Nessuno schema o planner frozen viene modificato.

Nella nuova convenzione experimentId delimita l'esperimento, blockId il blocco, replicateId la replica entro quel contesto e treatmentOrder l'ordine del trattamento. Il test preliminare T1, 2/2 PASS, ha dimostrato singleton non pairable e coppia intenzionale autorevole prima dell'implementazione delle statistiche.

## 3. AUTHORITATIVE PAIR KEY

`JSON.stringify([experimentId, blockId, replicateId])`.

La serializzazione della tupla evita collisioni da concatenazione e impedisce attraversamenti di esperimento, blocco o replica. Mode identifica il membro; treatmentOrder viene conservato e validato, non aggiunto alla chiave condivisa. Task, fixture, timestamp e ordine di lettura non creano relazioni.

## 4. AS-IS PAIRING

Riferimento: [TelemetryStorage.ts](../src/telemetry/TelemetryStorage.ts).

| Helper | Input | Key / selection | Heuristic | Used by | Keep / replace |
|---|---|---|---|---|---|
| buildPairs | Legacy summaries separati per mode | Fixture oppure task, category e model configuration | Join delle selezioni latest | Aggregate legacy e task convenience | Preservato; mai V5 |
| latestByKey | Legacy con inference timeout osservato | fixtureId oppure taskId; category; modelName; apiBaseUrl; seed; temperature; topP; inferenceTimeoutMs | Timestamp massimo, runId come tie-break | buildPairs | Preservato solo legacy |
| compareTask | Legacy del task e filtri richiesti | Convenience comparison | Selezione legacy esistente | Task comparison API | Preservato; non prova sperimentale V5 |

Il grouping interno legacy usa separatori NUL; il pairKey esposto usa `|`. Mancano experiment/block/replicate: non sono chiavi autorevoli di replicazione.

## 5. V5 AUTHORITATIVE PAIRING

[AuthoritativePairing.ts](../src/analytics/AuthoritativePairing.ts) valida schema, identita e mode, raggruppa la tripla e rifiuta ambiguita. [PairedAnalytics.ts](../src/analytics/PairedAnalytics.ts) risolve i membri solo dopo la validazione, riusa le metriche normalizzate Phase 9 e produce differenze, outcome, Oracle, coverage e ledger.

L'adapter analytics opera sui V5 selezionati dagli stessi filtri della richiesta. Nessun pairing runtime o persistence; nessun cambio al protocollo del planner singleton.

## 6. PAIR COMPLETENESS

Stati: COMPLETE, BASELINE_ONLY, MULTI_AGENT_ONLY, DUPLICATE_TREATMENT, IDENTITY_MISMATCH. COMPLETE richiede esattamente un BASELINE e un MULTI_AGENT compatibili per identita.

I runId duplicati vengono rilevati globalmente e invalidano tutti i gruppi interessati. Duplicati di trattamento, riferimenti ripetuti e input incompleti non vengono deduplicati, eliminati o risolti con latest/first wins. Il motivo DUPLICATE_RUN_ID resta esplicito anche nello stato aggregato di duplicazione.

## 7. IDENTITY VALIDATION

Experiment, block e replicate sono confini della chiave. Fixture snapshot, task e category divergenti producono IDENTITY_MISMATCH. Model config, configFingerprint o fingerprint payload divergenti mantengono la membership COMPLETE ma rendono il pair NON_COMPARABLE.

Mode non supportato e replication identity invalida falliscono esplicitamente. La validazione riusa l'helper frozen. Non si impone l'uguaglianza del semantic iteration target treatment-specific, escluso dal fingerprint frozen.

## 8. TREATMENT ORDER

Intero positivo preservato dall'artifact; ordini uguali nel pair sono un conflitto. Non si inventa un limite 1/2 diverso dal contratto. Ordine zero rifiutato anche dal grouping diretto.

Dataset reale: BASELINE:1 = 2, MULTI_AGENT:1 = 1, MULTI_AGENT:2 = 1. Solo la coppia intenzionale ha B:1/M:2; i due singleton restano separati. Questa distribuzione non dimostra counterbalancing o assenza di order effects.

## 9. BLOCK / REPLICATE BALANCE

Dataset reale selezionato: quattro V5, tre gruppi osservati in tre experiment/block distinti: un COMPLETE con due membri, un BASELINE_ONLY e un MULTI_AGENT_ONLY. Zero duplicate groups, identity mismatches e non-comparable pairs.

Ogni blocco espone run count, group count per stato, complete/non-comparable count e distribuzione degli ordini. La somma dei run dei blocchi e degli stati e quattro. Il ledger descrive repliche osservate; non inventa repliche pianificate ma mai registrate.

## 10. COMPARABILITY

Membership, comparability e disponibilita sono dimensioni separate. Un pair completo puo essere NON_COMPARABLE per configurazione oppure per comparability Phase 9 dei membri. Il motivo RUN_NOT_COMPARABLE e distinto da CONFIG_MISMATCH.

Ledger globale, blocchi e denominatori usano la comparability finale, non quella preliminare del grouping.

## 11. METRIC AVAILABILITY

Una metrica entra solo con pair completo, entrambi i run comparabili, eligibility soddisfatta e valore disponibile su entrambi i membri. successfulTokens richiede successo autonomo di entrambi; verifiedTokens candidateVerified di entrambi.

Zero osservato resta disponibile; null non diventa zero. Denominatore zero produce meanDelta null e presentazione Unavailable. Differenze o medie non finite generano un errore esplicito. Esclusioni disgiunte: PAIR_NOT_COMPLETE, NON_COMPARABLE, NOT_ELIGIBLE, UNAVAILABLE.

## 12. PAIRED NUMERIC DELTAS

Direzione: **MULTI_AGENT - BASELINE**. Media delle differenze entro i soli pair inclusi per quella metrica, in ordine deterministico della chiave.

Sono coperte tutte le 26 NUMERIC_METRICS Phase 9: token totali/successful/verified/prompt/completion/Coder/Reviewer; durate inference/Coder/Reviewer/Oracle/total/overhead; semantic iterations, technical attempts, invocazioni Coder/Reviewer; candidates/appliedCandidates/residualSastCount; added/deleted/churn process e final.

Segni negativi e positivi restano osservazioni: nessuna trasformazione in valore assoluto, improvement automatico o conclusione causale.

## 13. PAIRED AUTONOMOUS OUTCOMES

Quattro categorie: BOTH_SUCCESS, BASELINE_ONLY_SUCCESS, MULTI_AGENT_ONLY_SUCCESS, BOTH_FAILURE. Controllo dedicato: una osservazione per categoria.

Dataset reale: MULTI_AGENT_ONLY_SUCCESS = 1, tutte le altre = 0; denominatore 1, gruppi esclusi 2. Non vengono calcolate differenze numeriche fra booleani.

## 14. HUMAN-AUGMENTED

Flag per membro separati dall'outcome autonomo. La finalizzazione HUMAN reale del BASELINE fallito cambia il flag human, non la chiave, la membership o l'outcome autonomo. Non promuove successfulTokens o verifiedTokens autonomi.

## 15. ORACLE PAIRED ANALYSIS

Scope dichiarato: LAST_AUTONOMOUS_SEMANTIC_ITERATION_OR_EARLY_TECHNICAL_GATE. Ultimo assessment semantico autonomo; solo APPLICABILITY puo usare l'ultimo technical gate se non esiste una semantic iteration. Nessuna selezione timestamp o override human.

PASS/PASS, PASS/FAIL, FAIL/PASS, FAIL/FAIL producono BOTH_PASS, BASELINE_ONLY_PASS, MULTI_AGENT_ONLY_PASS, BOTH_FAIL. NOT_AVAILABLE, EXECUTION_ERROR, BLOCKED e assenza restano distinguibili nelle osservazioni, esclusi e mai convertiti in FAIL.

Sette controlli: quattro combinazioni incluse e tre escluse. Dataset reale: APPLICABILITY, BUILD_SYNTAX e SEMGREP BOTH_PASS; FUNCTIONAL_TEST MULTI_AGENT_ONLY_PASS. Denominatore 1 ed esclusi 2 per Oracle.

## 16. BUILD PAIRED ANALYSIS

Command outcome BUILD_SYNTAX e coverage restano separati. La coverage finale osservata riusa la classificazione Phase 9; assenza di assessment finale o BLOCKED non recupera una coverage precedente.

Controlli categoriali: COMPLETE/INCOMPLETE = 1 e UNAVAILABLE/COMPLETE = 1, pur con command PASS. Dataset reale: COMPLETE/COMPLETE = 1, denominatore 1, esclusi 2. Nessuno score o delta numerico di coverage.

## 17. PAIRED DENOMINATOR LEDGER

Dataset reale misto della sezione 21. Population = tre gruppi per ogni metrica; Excluded include i gruppi incompleti. Both Available e contato fra i pair comparabili; eligibility resta separata.

| Metric | Complete | Comparable | Both Available | Excluded | Denominator |
|---|---|---|---|---|---|
| tokens | 1 | 1 | 1 | 2 | 1 |
| successfulTokens | 1 | 1 | 0 | 3 | 0 |
| verifiedTokens | 1 | 1 | 0 | 3 | 0 |
| promptTokens | 1 | 1 | 1 | 2 | 1 |
| completionTokens | 1 | 1 | 1 | 2 | 1 |
| coderTokens | 1 | 1 | 1 | 2 | 1 |
| reviewerTokens | 1 | 1 | 1 | 2 | 1 |
| inferenceDurationMs | 1 | 1 | 1 | 2 | 1 |
| coderInferenceDurationMs | 1 | 1 | 1 | 2 | 1 |
| reviewerInferenceDurationMs | 1 | 1 | 1 | 2 | 1 |
| oracleDurationMs | 1 | 1 | 1 | 2 | 1 |
| totalDurationMs | 1 | 1 | 1 | 2 | 1 |
| orchestrationOverheadMs | 1 | 1 | 1 | 2 | 1 |
| semanticIterations | 1 | 1 | 1 | 2 | 1 |
| technicalAttempts | 1 | 1 | 1 | 2 | 1 |
| coderInvocations | 1 | 1 | 1 | 2 | 1 |
| reviewerInvocations | 1 | 1 | 1 | 2 | 1 |
| candidates | 1 | 1 | 1 | 2 | 1 |
| appliedCandidates | 1 | 1 | 1 | 2 | 1 |
| residualSastCount | 1 | 1 | 1 | 2 | 1 |
| processAddedLines | 1 | 1 | 1 | 2 | 1 |
| processDeletedLines | 1 | 1 | 1 | 2 | 1 |
| finalAddedLines | 1 | 1 | 1 | 2 | 1 |
| finalDeletedLines | 1 | 1 | 1 | 2 | 1 |
| processCodeChurnLines | 1 | 1 | 1 | 2 | 1 |
| finalCodeChurnLines | 1 | 1 | 1 | 2 | 1 |

Per ogni riga: population = denominator + excluded; somma delle esclusioni = excluded. Non si usa il raw run count come paired denominator.

## 18. RAW VS PAIRED DENOMINATORS

Dataset misto: sei raw run = quattro V5 e due legacy; tre successi autonomi e un Human-Augmented. Un pair V5 completo, due gruppi V5 incompleti, una convenience pair legacy.

Il test confronta profondamente il raw analytics report con la funzione Phase 9 originale e gli aggregati UNPAIRED per mode. Raw totalRuns, success, averages, Oracle states e human counts restano quelli della pipeline frozen. I singleton incompleti rimangono nel raw dataset.

Il marker frozen comparison.v5Pairing = DEFERRED_PHASE_13 resta nel vecchio contenitore UNPAIRED per compatibilita: **non e il capability flag della nuova vista**. La nuova capacita e il campo separato authoritativePairing.

## 19. MEAN DELTA VERIFICATION

Controlli di aritmetica dichiarati, non nuove prove di esecuzione:

| Replicate | B tokens | M tokens | Delta |
|---|---|---|---|
| p1 | 0 | 10 | +10 |
| p2 | 100 | 50 | -50 |
| unpaired | 1000 | unavailable | excluded |

Manuale: (10 - 50) / 2 = **-20**. Implementazione: **-20**, denominatore 2, esclusi 1. Differenza fra medie unpaired: (10+50)/2 - (0+100+1000)/3 = **-336.6666666666667**, intenzionalmente diversa.

## 20. LEGACY PAIRING

V1-V4 restano nel percorso convenience esistente, marcato LEGACY_HEURISTIC. V5 usa esclusivamente V5_AUTHORITATIVE; nessun cross-version pair. buildPairs, latestByKey e compareTask non sono stati modificati.

## 21. REAL ARTIFACT ROUNDTRIP

Il nuovo helper [PairedV5Execution.ts](../tests/helpers/PairedV5Execution.ts) esegue due singleton HTTP esistenti, poi due FSM reali con identita correlata preassegnata. I quattro V5 sono persistiti con plan/runtime identity coerenti, riletti e validati.

L'integrazione aggiunge due artifact legacy reali tramite il writer legacy pubblico. Git, Build, Functional Test, storage e route Fastify sono reali; le risposte modello e Semgrep sono controllate e dichiarate. I controlli metrici sintetici non sostituiscono questo percorso primario.

Tripla della coppia osservata nel ledger: experimentId 09bccf8d-2688-4682-b7a4-186e9d83e2c8, blockId 154a8f5c-48ff-473e-b686-1d9c2eaaa783, replicateId 67e8436e-de7d-441a-97e9-c92b852f8aa9.

## 22. HUMAN FINALIZATION ROUNDTRIP

Applicability/apply, Build e Test reali, gate Semgrep controllato, commit Git effettivo e finalizzazione HUMAN tramite writer pubblico. Artifact riletto: human flag BASELINE true, chiave invariata e MULTI_AGENT_ONLY_SUCCESS invariato.

## 23. REPLAY DETERMINISM

Due letture API/replay consecutive, parser V5 reale e paired output deep-equal. Test aggiuntivi con input deep-frozen, invertito e permutato verificano immutabilita e indipendenza dall'ordine.

Il vettore dei 13 contatori runtime prima/dopo analisi e replay resta identico. Il core paired non importa o invoca Git, modelli, Build, scanner o Functional Test.

## 24. API INTEGRATION

GET /api/analytics/summary restituisce additivamente authoritativePairing e legacyPairingKind. La route reale, esercitata con Fastify inject e storage della fixture, restituisce esattamente il report ottenuto dallo storage.

Nessun cambio di endpoint, payload di esecuzione, artifact schema, writer o replay. I nuovi campi del tipo sono opzionali per compatibilita dei consumer esistenti.

## 25. FRONTEND INTEGRATION

[AnalyticsView.tsx](../client/src/components/AnalyticsView.tsx) aggiunge il render di [AuthoritativePairingDisplay.tsx](../client/src/components/AuthoritativePairingDisplay.tsx), distinto da raw UNPAIRED e legacy convenience.

Il client non costruisce coppie o statistiche. Mostra complete/incomplete/duplicate/mismatch/non-comparable, outcome e paired denominators, differenze signed, zero e Unavailable. Copy esplicitamente non causale.

SSR test e browser locale sul componente reale con un backend snapshot osservato: 26 righe, zero/unavailable e treatment order visibili. Il check mobile ha rilevato overflow iniziale: corretto con scroll orizzontale confinato alla tabella. Verifica finale desktop 1265 <= 1280 px e mobile 375 <= 390 px. Si tratta del componente SSR isolato, non di una dichiarazione di live full-SPA browser coverage. Probe arrestato dopo il controllo.

## 26. STATISTICAL SCOPE

Implementati grouping autorevole, conti categoriali, differenze e medie paired osservate, availability/exclusion ledger e conti per blocco/ordine.

Non implementati inferential statistics, p-value, confidence interval, hypothesis test, effect size, causal identification, order-effect modelling o studio counterbalanced. Nessuna affermazione di efficacia live LLM/SAST.

## 27. TEST RESULTS

- T1: [AuthoritativePairIdentity.test.ts](../tests/AuthoritativePairIdentity.test.ts), 2/2 PASS prima delle statistiche.
- T2: [PairedAnalytics.test.ts](../tests/PairedAnalytics.test.ts), 44/44 PASS; tutti i 26 campi metrici, grouping, duplicati, mismatch, outcome, Oracle, coverage, frontend e roundtrip.
- Focused con regressioni analytics/frontend e Q01-Q10: 5 suite / 180 test PASS.
- Focused definitivo dopo il fix responsive: 2 suite / 46 test PASS.

Due tentativi di compilazione iniziali hanno rilevato un import inutilizzato e una tuple inference incompatibile con exactOptionalPropertyTypes; corretti prima delle verifiche finali. I log dei tentativi sono conservati. Nessun test frozen modificato.

## 28. FULL SUITE RESULTS

| Final campaign | Suites | Tests | Result |
|---|---|---|---|
| First | 97 | 1170 | PASS |
| Stability | 97 | 1170 | PASS |
| Randomized, seed 20261117 | 97 | 1170 | PASS |

Nei tre run finali: zero failed suite/test, skipped, pending, todo, open handles e lifecycle errors rilevati.

Trasparenza sui tentativi: una precedente campagna completa ha avuto 1/1170 failure nel test frozen di rollback CREATE, superando il deadline preesistente di 5 secondi, con cleanup EBUSY. Il ritardo sottostante non e stato misurato. La fixture posseduta e stata rimossa dopo la fine del processo; la suite [CreateScopeRuntime.test.ts](../tests/CreateScopeRuntime.test.ts) e passata isolatamente 19/19, incluso il caso in 3297 ms. Nessuna modifica frozen, al codice o ai timeout; successivamente sono passati tutti i tre run completi sopra. Evidenza fallita conservata, non sovrascritta.

## 29. BUILD RESULTS

`npm run build`: PASS. `npm run build:client`: PASS, 1509 moduli, bundle 256.31 kB (gzip 78.72 kB). Nessuna dipendenza aggiunta o reinstallata.

## 30. FROZEN REGRESSION

Verificati in ciascuno dei tre run completi:

| Group | Suites | Tests | Result |
|---|---|---|---|
| Phase 8 | 18 | 259 | PASS |
| Extra runtime invariants | 3 | 34 | PASS |
| Phase 9 | 5 | 89 | PASS |
| Phase 10 | 2 | 105 | PASS |
| Phase 12 Q01-Q10 | 1 | 10 | PASS |
| Legacy | 6 | 38 | PASS |
| Frozen selected total | 35 | 535 | PASS |

L'intera baseline di comportamento Phase 11/12, 95 suite / 1124 test, resta inclusa e verde; le due nuove suite sono additive.

## 31. SOURCE AUDIT

Scansione dei sei nuovi sorgenti e ispezione separata dei tre adapter additivi. Dodici match: nove VALID e tre TEST_ONLY. Quattro riferimenti separati: tre VALID e uno LEGACY_REQUIRED. Zero BUG residui.

| Pattern / surface | Classification | Evidence |
|---|---|---|
| Tre `?? 0` | VALID | Inizializzazione contatori ID, order e coverage; mai metriche mancanti |
| Cinque sort nel core nuovo | VALID | Copie di entries oppure nuovi array map; input non mutato |
| Causal wording | VALID | Disclaimer esplicito, non conclusione |
| Sort/assertion e stringhe negative nei test | TEST_ONLY | Nessun selector latest/timestamp nel core V5 |
| buildPairs/latestByKey legacy | LEGACY_REQUIRED | Invariati, V1-V4 soltanto |
| Marker UNPAIRED frozen e adapter | VALID | Compatibilita e nuova vista distinta, non formula raw |

Nessun nearest timestamp, task/fixture-only key, fallback pair, missing-to-zero, boolean-to-number non dichiarato, unsafe cast, TODO/FIXME, test skip/only/todo, Date.now, Math.random o inferenza statistica introdotto nel core. git diff --check PASS; controllo whitespace anche dei nuovi file.

## 32. FILE MODIFICATI

Modificati rispetto alla baseline, solo additivamente:

- [analytics.ts](../src/types/analytics.ts): tipi della risposta.
- [TelemetryStorage.ts](../src/telemetry/TelemetryStorage.ts): solo adapter di aggregazione.
- [AnalyticsView.tsx](../client/src/components/AnalyticsView.tsx): import/render della vista paired.

Aggiunti:

- [AuthoritativePairing.ts](../src/analytics/AuthoritativePairing.ts).
- [PairedAnalytics.ts](../src/analytics/PairedAnalytics.ts).
- [AuthoritativePairingDisplay.tsx](../client/src/components/AuthoritativePairingDisplay.tsx).
- [PairedV5Execution.ts](../tests/helpers/PairedV5Execution.ts).
- [AuthoritativePairIdentity.test.ts](../tests/AuthoritativePairIdentity.test.ts).
- [PairedAnalytics.test.ts](../tests/PairedAnalytics.test.ts).
- [PHASE_13_FINAL_REPORT.md](PHASE_13_FINAL_REPORT.md).
- [PHASE_13_EVIDENCE_LEDGER.json](PHASE_13_EVIDENCE_LEDGER.json).

Totale Phase 13: tre modifiche e otto aggiunte. Scratch/probe e namespace temporaneo del runner rimossi; JSON/log di verifica conservati nella sessione. Nessun commit automatico.

## 33. SCOPE CHECK

| Question | Answer |
|---|---|
| experimentV5.ts changed? | NO |
| ReplicationExecutionPlan changed? | NO |
| RefinementFSM changed? | NO |
| TelemetryStorage persistence changed? | NO |
| ArtifactPersistenceInvariants changed? | NO |
| Analytics raw formulas changed? | NO |
| New paired analytics introduced? | YES: vista descrittiva additiva secondo convenzione Phase 13 autorizzata |
| Frontend raw semantics changed? | NO |
| Frontend paired presentation introduced? | YES: solo rendering del nuovo report backend |
| Legacy pairing semantics changed? | NO |
| latestByKey used for V5 pairing? | NO |
| Timestamp pairing used? | NO |
| Automatic duplicate resolution introduced? | NO |
| Human finalization changes autonomous pair result? | NO |
| Inferential statistics introduced? | NO |
| Pairing implemented in frontend? | NO |
| Phase 14 started? | NO |

## 34. DEFERRED ITEMS

- PHASE 14.

## 35. COMPLETENESS CHECK

T1/T2 sono definiti nella sezione 27; i risultati completi e i valori osservati sono nel ledger.

| # | Criterion | PASS/FAIL/BLOCKED | Evidence |
|---|---|---|---|
| 1 | semantics ReplicationIdentity ricostruite; | PASS | T1; sezione 2 |
| 2 | authoritative pair key documentata; | PASS | Sezione 3 |
| 3 | experiment boundary applicato; | PASS | T2; sezioni 3, 7 |
| 4 | replicate identity applicata; | PASS | T2; sezione 3 |
| 5 | block identity applicata; | PASS | T2; sezioni 3, 9 |
| 6 | treatment order preservato; | PASS | T1/T2; sezione 8 |
| 7 | exactly-one BASELINE richiesto; | PASS | T2; sezione 6 |
| 8 | exactly-one MULTI_AGENT richiesto; | PASS | T2; sezione 6 |
| 9 | complete pair rappresentato; | PASS | T1/T2 |
| 10 | Baseline-only rappresentato; | PASS | T1/T2 |
| 11 | Multi-Agent-only rappresentato; | PASS | T1/T2 |
| 12 | duplicate Baseline rilevato; | PASS | T2 |
| 13 | duplicate Multi-Agent rilevato; | PASS | T2 |
| 14 | duplicate run identity rilevato; | PASS | T2; sezione 6 |
| 15 | nessun latest-wins nel path V5; | PASS | Sezioni 5, 31 |
| 16 | nessun timestamp pairing V5; | PASS | Sezioni 3, 31 |
| 17 | fixture mismatch rilevato; | PASS | T2; sezione 7 |
| 18 | config mismatch rilevato; | PASS | T2; sezione 7 |
| 19 | mode mismatch fail-closed; | PASS | T2; sezione 7 |
| 20 | incomplete pairs non rimossi dai raw analytics; | PASS | T2; sezione 18 |
| 21 | pairing completeness distinta da comparability; | PASS | T2; sezione 10 |
| 22 | metric availability distinta dalla pair completeness; | PASS | T2; sezione 11 |
| 23 | paired numeric denominator metric-specific; | PASS | T2; sezione 17 |
| 24 | paired autonomous denominator corretto; | PASS | T2; sezione 13 |
| 25 | autonomous paired outcome categoriale; | PASS | T2; sezione 13 |
| 26 | Human-Augmented non cambia autonomous paired outcome; | PASS | T2; sezione 22 |
| 27 | paired delta direction documentata; | PASS | Sezione 12 |
| 28 | paired delta = Multi-Agent - Baseline o convenzione frozen verificata; | PASS | T2; sezioni 12, 19 |
| 29 | observed zero incluso; | PASS | T2; sezioni 11, 25 |
| 30 | unavailable escluso; | PASS | T2; sezione 11 |
| 31 | denominator zero → unavailable; | PASS | T2; sezioni 11, 25 |
| 32 | nessun NaN; | PASS | T2; finite guards; ledger |
| 33 | nessun Infinity; | PASS | T2; finite guards; ledger |
| 34 | tokens paired corretti; | PASS | T2; sezione 19 |
| 35 | inference duration paired corretta; | PASS | T2, controllo metrico |
| 36 | Oracle duration paired corretta; | PASS | T2, controllo metrico |
| 37 | semantic iterations paired corrette; | PASS | T2, controllo metrico |
| 38 | technical attempts paired corretti; | PASS | T2, controllo metrico |
| 39 | Coder invocations paired corrette; | PASS | T2, controllo metrico |
| 40 | Reviewer invocations paired corrette; | PASS | T2, controllo metrico |
| 41 | candidate counts paired corretti; | PASS | T2, controlli metrici |
| 42 | churn paired corretto dove disponibile; | PASS | T2, controlli metrici |
| 43 | Oracle paired states non collapsed; | PASS | T2; sezione 15 |
| 44 | Build coverage paired states non collapsed; | PASS | T2; sezione 16 |
| 45 | raw denominators Phase 9 invariati; | PASS | T2; sezione 18 |
| 46 | unpaired aggregates Phase 9 invariati; | PASS | T2; sezione 18 |
| 47 | paired denominator separato; | PASS | Sezioni 17, 18 |
| 48 | pair ledger contabilmente coerente; | PASS | T2; sezioni 9, 17 |
| 49 | metric ledger contabilmente coerente; | PASS | T2; sezione 17; ledger |
| 50 | per-block counts disponibili; | PASS | T2; sezione 9 |
| 51 | replicate balance verificabile; | PASS | T2; sezione 9 |
| 52 | treatment order distribution disponibile; | PASS | T2; sezione 8 |
| 53 | mixed V1-V4/V5 non crea cross-version pair; | PASS | T2; sezione 20 |
| 54 | legacy pairing preservato; | PASS | Sezioni 20, 30 |
| 55 | legacy pairing distinto da authoritative V5; | PASS | T2; sezioni 20, 24 |
| 56 | pairing output deterministic; | PASS | T2; sezione 23 |
| 57 | input order independence; | PASS | T2; sezione 23 |
| 58 | input immutability; | PASS | T2; deepFreeze |
| 59 | duplicate input non deduplicato silenziosamente; | PASS | T2; sezione 6 |
| 60 | real artifact pair test PASS; | PASS | T1/T2; sezione 21 |
| 61 | human-finalized pair roundtrip PASS; | PASS | T2; sezione 22 |
| 62 | replay paired output deep-equal; | PASS | T2; sezione 23 |
| 63 | pairing non riesegue runtime; | PASS | T2; contatori e source audit |
| 64 | API pairing additiva; | PASS | T2; sezione 24 |
| 65 | frontend paired view distinta; | PASS | T2; sezione 25 |
| 66 | frontend paired denominator visibile; | PASS | T2; browser; sezione 25 |
| 67 | frontend denominator zero unavailable; | PASS | T2; browser; sezione 25 |
| 68 | frontend observed delta zero mostrato zero; | PASS | T2; browser; sezione 25 |
| 69 | frontend non suggerisce causalità; | PASS | T2; disclaimer |
| 70 | paired mean delta non calcolato come difference of aggregate means; | PASS | T2; sezione 19 |
| 71 | paired success four-state test PASS; | PASS | T2; sezione 13 |
| 72 | paired Oracle exclusion test PASS; | PASS | T2; sezione 15 |
| 73 | Build coverage paired test PASS; | PASS | T2; sezione 16 |
| 74 | Phase 8 regression PASS; | PASS | Tre full; sezione 30 |
| 75 | Phase 9 regression PASS; | PASS | Tre full; sezione 30 |
| 76 | Phase 10 regression PASS; | PASS | Tre full; sezione 30 |
| 77 | Phase 11 full-suite behavior PASS; | PASS | Tre full; sezioni 28, 30 |
| 78 | Phase 12 Q01-Q10 PASS; | PASS | Focused e tre full |
| 79 | legacy regression PASS; | PASS | Tre full; sezione 30 |
| 80 | full suite first run PASS; | PASS | Final first: 97/1170 |
| 81 | full suite stability run PASS; | PASS | Final stability: 97/1170 |
| 82 | randomized full suite PASS; | PASS | Final random: 97/1170; seed 20261117 |
| 83 | zero failed tests; | PASS | Tre run finali |
| 84 | zero skipped core; | PASS | Tre run finali |
| 85 | zero pending; | PASS | Tre run finali |
| 86 | zero todo; | PASS | Tre run finali |
| 87 | backend build PASS; | PASS | Sezione 29 |
| 88 | client build PASS; | PASS | Sezione 29 |
| 89 | source audit zero BUG; | PASS | Sezione 31 |
| 90 | experimentV5.ts unchanged; | PASS | SHA256 baseline |
| 91 | ReplicationExecutionPlan unchanged; | PASS | SHA256 baseline |
| 92 | runtime semantics unchanged; | PASS | SHA256; frozen regressions |
| 93 | persistence/replay unchanged; | PASS | Adapter-only delta; SHA256; regressions |
| 94 | raw analytics semantics unchanged; | PASS | SHA256; T2 equality; regressions |
| 95 | frontend raw semantics unchanged; | PASS | SHA256; Phase 10 regressions |
| 96 | no inferential statistics added; | PASS | Sezioni 26, 31 |
| 97 | no Phase 14 work started; | PASS | Scope audit |
| 98 | git diff limited to scope; | PASS | Tre modifiche; otto aggiunte |
| 99 | git diff check PASS; | PASS | Audit finale; whitespace |
| 100 | no new regression. | PASS | Tre full; build; frozen regressions |

## 36. FINAL STATUS

100 PASS, 0 FAIL, 0 BLOCKED.

PHASE 13 STATUS: COMPLETE
