# PHASE 9 - FINAL REPORT

## 1. FROZEN BASELINE CONFIRMATION

Fasi 1-8 frozen. La baseline post-Re-Closure comprende 198 file: 191 sono
byte-identici; i sette delta sono esclusivamente tipi/consumer analytics,
quattro suite analytics e due annotazioni di tipo frontend. A questi si
aggiungono il modulo analytics, la nuova suite e questo report.

Il confronto incrementale rispetto alla baseline, non rispetto al solo HEAD,
conferma identici tutti i 21 metodi non modificati di TelemetryStorage, inclusi
saveRun, saveLegacyRun, materializeStoredRunV5, updateRun,
updateStoredRunV5Finalization, getRun, readStoredRuns, materializeRun, writeRun,
createMetadata, normalizeTelemetry e normalizeLegacyV1. Nessuna modifica a
runtime, materializer, schema persisted, replay o finalization server flow.
Le dichiarazioni legacy StoredRunV1-V4, ExperimentMetadata e ExperimentProfile
rimangono invariate.

## 2. AS-IS ANALYTICS PIPELINE

Pipeline investigata prima degli edit:

1. [TelemetryStorage.ts](../src/telemetry/TelemetryStorage.ts): readStoredRuns
   legge/valida gli artifact; readRuns eliminava V5.
2. listRuns/getAggregatedMetrics materializzavano il legacy e chiamavano
   toSummary; aggregateMode calcolava le proiezioni esistenti.
3. buildPairs/latestByKey selezionavano coppie legacy per fixture/configurazione.
4. Le route summary/history/compare del server inoltravano i risultati al
   consumer [AnalyticsView.tsx](../client/src/components/AnalyticsView.tsx).

Problemi AS-IS: V5 assente, missing test/SAST convertiti in zero, denominatori
non uniformemente osservabili, nessuna distinzione precisa dei record V5.
La pipeline attuale conserva reader/materializer/API e inserisce un adapter
version-aware e il modulo puro
[AnalyticsSemantics.ts](../src/analytics/AnalyticsSemantics.ts).

## 3. METRIC INVENTORY

N = artifact validi selezionati dai filtri; O(m) = osservazioni finite,
non negative, disponibili ed eleggibili per m. Nel confronto O richiede anche
comparability COMPARABLE. Le durate sono in millisecondi.

| Metric | Population | Numerator | Denominator | Availability |
|---|---|---|---|---|
| tokens | N | Somma total token completi | O(tokens) | Tutto l'usage richiesto disponibile |
| successfulTokens | N, eligibility successo autonomo | Somma token degli eligible observed | O(successfulTokens) | Successo autonomo e token disponibili |
| verifiedTokens | N, eligibility candidateVerified | Somma token degli eligible observed | O(verifiedTokens) | Verifica autonoma, non override umano |
| promptTokens | N | Somma prompt osservati | O(promptTokens) | Usage completo richiesto |
| completionTokens | N | Somma completion osservate | O(completionTokens) | Usage completo richiesto |
| coderTokens | N | Somma token Coder completi | O(coderTokens) | Tutte le invocazioni Coder osservate |
| reviewerTokens | N | Somma token Reviewer completi | O(reviewerTokens) | Tutte le invocazioni Reviewer osservate |
| inferenceDurationMs | N | Somma inference osservata | O(inferenceDurationMs) | V5 dalle invocazioni; legacy frozen |
| coderInferenceDurationMs | N | Somma inference Coder | O(coderInferenceDurationMs) | V5 invocation usage; V2-V4 role telemetry |
| reviewerInferenceDurationMs | N | Somma inference Reviewer | O(reviewerInferenceDurationMs) | V5 invocation usage; V2-V4 role telemetry |
| oracleDurationMs | N | Somma Oracle duration osservata | O(oracleDurationMs) | Flag disponibile e valore; V1 escluso |
| totalDurationMs | N | Somma totalDuration persistita | O(totalDurationMs) | Valore osservato, non ricostruzione delle parti |
| orchestrationOverheadMs | N | Somma CPU diagnostica persistita | O(orchestrationOverheadMs) | NODE_PROCESS_CPU; non wall-clock overhead |
| semanticIterations | N | Somma lunghezze semanticIterations | O(semanticIterations) | V5; legacy unknown |
| technicalAttempts | N | Somma lunghezze technicalAttempts | O(technicalAttempts) | V5; legacy unknown |
| coderInvocations | N | Somma Coder invocationObserved | O(coderInvocations) | V5; legacy unknown |
| reviewerInvocations | N | Somma lunghezze reviewerInvocations | O(reviewerInvocations) | V5; legacy unknown |
| candidates | N | Somma lunghezze candidates | O(candidates) | V5; legacy unknown |
| appliedCandidates | N | Somma candidate con appliedPatch | O(appliedCandidates) | Conteggio apply, NON verified repair |
| residualSastCount | N | Somma finding finali osservati | O(residualSastCount) | Oracle PASS/FAIL con findings |
| processAddedLines | N | Somma linee aggiunte di processo | O(processAddedLines) | Provenance autonoma disponibile |
| processDeletedLines | N | Somma linee eliminate di processo | O(processDeletedLines) | Provenance autonoma disponibile |
| finalAddedLines | N | Somma linee aggiunte del finale autonomo | O(finalAddedLines) | Ultimo candidate semantico applicato |
| finalDeletedLines | N | Somma linee eliminate del finale autonomo | O(finalDeletedLines) | Ultimo candidate semantico applicato |
| processCodeChurnLines | N | Somma added+deleted di processo | O(processCodeChurnLines) | Componenti osservate |
| finalCodeChurnLines | N | Somma added+deleted finali autonomi | O(finalCodeChurnLines) | Componenti osservate |
| Autonomous success | N | Successi autonomi | Outcome autonomi terminali conosciuti | False osservato incluso |
| Human-Augmented | N | Flag Human-Augmented true | Flag umani conosciuti | V1 unknown escluso |
| Approved human override | N | Approved Human-Augmented | Approved con flag umano conosciuto | Non-approved NOT_ELIGIBLE |
| Process/final grounding, lines/hunks | N | Somma ungrounded opportunities | Somma old-side lines/hunks | Source snapshot disponibile |
| Oracle pass rate, per Oracle | Osservazioni Oracle | PASS | PASS+FAIL | Altri tre stati separati |
| Build coverage | Osservazioni Build non BLOCKED | Conteggi COMPLETE/INCOMPLETE/UNAVAILABLE | Conteggio, nessun rate implicito | Manifest esplicito, non command PASS |
| Test pass rate e test counts | Ultimo risultato autonomo | Passed; singoli counts | Total tests per rate | PASS/FAIL con report osservato |
| SAST errors/warnings | Ultimo risultato autonomo | Finding per severita | Conteggio, non media implicita | PASS/FAIL con finding osservati |
| Applicability/fuzzy flags | Osservazioni di patch/gate | Booleano osservato | Non applicabile | Nessuna osservazione: null |
| Failure/finalization breakdown | N | Conteggi per categoria/stato strutturato | Conteggio, non percentuale implicita | Nessun parsing di messaggi |
| Raw convergence | N per mode | autonomousRunSucceeded | N per mode | KPI legacy preservato |
| Valid convergence | N per mode | Successi in CONVERGED/UNRESOLVED | CONVERGED+UNRESOLVED | Esclusi FAILED/INFRA, KPI legacy distinto |
| Convergence distribution | N per mode | Bucket legacy 1/2/3/N_MAX | Popolazione meno invalid del KPI | N_MAX significa bucket UNRESOLVED legacy |
| Autonomous recovery | Coppie legacy convenience | Coppie eligible recovered | Baseline UNRESOLVED nelle coppie | INFRA/FAILED esclusi separatamente |

Le medie legacy esposte rimandano alle corrispondenti osservazioni sopra.
La distribuzione legacy non certifica l'esaurimento del budget semantico:
per i conteggi precisi V5 si usano i nuovi record, non il nome N_MAX.

## 4. VERSION-AWARE NORMALIZATION

- V1: materializzazione frozen; report Pytest legacy normalizzato prima della
  view analytics; Oracle duration e usage per ruolo non comparabili; human
  augmentation e comparability UNKNOWN. Il timeout tecnico materializzato
  non viene promosso a osservazione comparativa.
- V2/V3/V4: osservazioni e flag dei contratti legacy conservati, senza
  trasformare iteration legacy in precise semantic iteration/attempt/invocation.
- V5 pre-amendment: supportato senza i nuovi campi opzionali; applicability
  semantica usata se manca l'array dei gate; vecchia buildCoverage supportata.
- V5 amended: invocation/attempt/candidate/semantic records e Build evidence
  espliciti. Snapshot senza targetSources rende unavailable il solo grounding,
  non elimina le altre osservazioni.

Nessun artifact viene riscritto o migrato dall'analytics.

## 5. POPULATION / ELIGIBILITY / COMPARABILITY

Population e totalRuns contano tutte le righe validate dopo mode/category/model
filter, senza latestByKey o deduplicazione delle repliche.

Eligibility dipende dalla metrica: terminalita autonoma per success rate,
successo per successfulTokens, candidateVerified per verifiedTokens,
APPROVED per approvedHumanAugmented. FAILED e INFRASTRUCTURE_ERROR conosciuti
sono eligible per il successo autonomo, non invalid observations.

Comparability e distinta: COMPARABLE, NOT_COMPARABLE, UNKNOWN. La descrizione
usa osservazioni disponibili anche non comparabili; il confronto unpaired
esclude NOT_COMPARABLE e LEGACY_UNKNOWN con motivi separati.

## 6. AUTONOMOUS SUCCESS

Numerator = numero di outcome autonomi riusciti; denominator = outcome terminali
conosciuti, inclusi i fallimenti. Zero successi su N eligible produce 0%;
nessun eligible produce null. Non si usano finalPatch, approved o override
umano per inferire un successo autonomo.

Il legacy valid-convergence rate rimane un KPI separato e non definisce
l'eligibility del nuovo success rate.

## 7. HUMAN-AUGMENTED

Esposti ledger e conteggi separati: humanAugmentedCount,
autonomousFailureNotFinalizedCount, autonomousFailureHumanAugmentedCount,
finalizationRejectedCount e approvedHumanAugmented.

humanOverrideRatePct usa APPROVED con flag umano conosciuto. V1 unknown non e
false. Il roundtrip 8D reale, da extraction failure a override approvato,
lascia invariati numerator e denominator del successo autonomo.

## 8. DENOMINATOR LEDGER

Ogni metrica numerica espone population/included/excluded/numerator/denominator/
value/exclusions. Esclusioni: UNAVAILABLE, NOT_COMPARABLE, LEGACY_UNKNOWN,
INVALID_FOR_METRIC, NOT_ELIGIBLE.

La tabella seguente riporta il caso controllato 0/10/unavailable verificato
individualmente per ciascuna metrica. Sono fixture della view pura, NON
risultati sperimentali o nuovi artifact persisted.

| Metric | Population | Included | Excluded | Numerator | Denominator |
|---|---:|---:|---:|---:|---:|
| tokens | 3 | 2 | 1 | 10 | 2 |
| successfulTokens | 3 | 2 | 1 | 10 | 2 |
| verifiedTokens | 3 | 2 | 1 | 10 | 2 |
| promptTokens | 3 | 2 | 1 | 10 | 2 |
| completionTokens | 3 | 2 | 1 | 10 | 2 |
| coderTokens | 3 | 2 | 1 | 10 | 2 |
| reviewerTokens | 3 | 2 | 1 | 10 | 2 |
| inferenceDurationMs | 3 | 2 | 1 | 10 | 2 |
| coderInferenceDurationMs | 3 | 2 | 1 | 10 | 2 |
| reviewerInferenceDurationMs | 3 | 2 | 1 | 10 | 2 |
| oracleDurationMs | 3 | 2 | 1 | 10 | 2 |
| totalDurationMs | 3 | 2 | 1 | 10 | 2 |
| orchestrationOverheadMs | 3 | 2 | 1 | 10 | 2 |
| semanticIterations | 3 | 2 | 1 | 10 | 2 |
| technicalAttempts | 3 | 2 | 1 | 10 | 2 |
| coderInvocations | 3 | 2 | 1 | 10 | 2 |
| reviewerInvocations | 3 | 2 | 1 | 10 | 2 |
| candidates | 3 | 2 | 1 | 10 | 2 |
| appliedCandidates | 3 | 2 | 1 | 10 | 2 |
| residualSastCount | 3 | 2 | 1 | 10 | 2 |
| processAddedLines | 3 | 2 | 1 | 10 | 2 |
| processDeletedLines | 3 | 2 | 1 | 10 | 2 |
| finalAddedLines | 3 | 2 | 1 | 10 | 2 |
| finalDeletedLines | 3 | 2 | 1 | 10 | 2 |
| processCodeChurnLines | 3 | 2 | 1 | 10 | 2 |
| finalCodeChurnLines | 3 | 2 | 1 | 10 | 2 |
| Autonomous success, one success | 1 | 1 | 0 | 1 | 1 |
| Autonomous success, one failure | 1 | 1 | 0 | 0 | 1 |
| Human-Augmented, one human override | 1 | 1 | 0 | 1 | 1 |
| Approved human, one approved override | 1 | 1 | 0 | 1 | 1 |
| Oracle with each of five statuses once | 5 | 2 | 3 | 1 | 2 |
| Each pooled grounding metric | N runs | Source-known valid runs | Other runs | Sum bad opportunities | Sum line/hunk opportunities |

Grounding included/excluded sono conteggi di RUN, mentre numerator/denominator
sono LINEE/HUNK: denominator non deve essere uguale a included. Zero opportunita
note non e una source observation mancante; il rate rimane null se il totale
delle opportunita e zero. I quattro ledger sono processLines/processHunks/
finalLines/finalHunks.

Raw/valid convergence hanno numerator/denominator dedicati; recovery espone
eligible/excluded pairs e il numerator e verificabile dalle pairedTasks.
I test verificano included+excluded=population ed esclusioni sommate=excluded.

## 9. NUMERIC AVAILABILITY

Zero osservato incluso; null escluso; all-unavailable e denominator zero
restituiscono null, non zero/false. NaN, infinities e negativi sono
INVALID_FOR_METRIC. Overflow della somma rende invalido l'intero insieme di
osservazioni di quella metrica, con numerator/denominator finiti azzerati,
esclusioni esplicite e value null, mai un risultato riuscito artificiale.

Test/SAST senza risultato PASS/FAIL restano null. Applicability/fuzzy senza
osservazioni non diventano false; uno stato Oracle unavailable non diventa FAIL.

## 10. TOKEN ANALYTICS

V5 usa coderInvocations con invocationObserved e reviewerInvocations; non somma
due volte cumulative usage e invocation usage.

Per un ruolo il costo e disponibile solo se tutte le invocazioni richieste
hanno usage disponibile e finito. Un ruolo senza alcuna invocazione ha costo
noto zero. Una invocazione esistente con usage mancante NON costa zero.

Il totale richiede entrambi i ruoli completi, inclusi prompt/completion.
Usage parziale e distinto tramite availability dei ruoli e i conteggi
observedInvocations/unavailableInvocations per ruolo. Non viene presentata
una somma parziale come total cost. Successful e verified token means hanno
eligibility diversa. Legacy usage mantiene le regole frozen.

## 11. DURATION ANALYTICS

Denominator distinto per inference totale, inference per ruolo, Oracle,
total duration e orchestration CPU. V5 inference deriva dalle invocazioni
osservate, separando Coder e Reviewer. Oracle richiede il flag disponibile;
false esclude solo da quella media, non da totalRuns.

totalDurationMs e il valore autonomo cumulativeTelemetry persistito: non si
sommano inference+Oracle+CPU, non si assume che CPU diagnostica sia tempo
wall-clock e non si aggiunge il tempo di finalizzazione umana.

## 12. ITERATION / ATTEMPT / INVOCATION ANALYTICS

V5 usa esclusivamente le rispettive arrays. Il caso reale di rejection
anti-flapping ha 1 semantic iteration, 3 technical attempts, 3 Coder
invocations, 1 Reviewer invocation, 3 candidates e 1 applied candidate.
Extraction failure ha 0 semantic iterations, 1 attempt, 1 Coder invocation
e 0 candidates/Reviewer.

Normalization/applicability/apply non creano model invocations. V1-V4 hanno
LEGACY_UNKNOWN per i nuovi contatori precisi; totalIterations legacy non e
rinominato o reinterpretato.

## 13. ORACLE ANALYTICS

PASS, FAIL, NOT_AVAILABLE, EXECUTION_ERROR, BLOCKED sono conteggi distinti.
Pass-rate numerator = PASS; denominator = PASS+FAIL. Gli altri stati sono
NOT_ELIGIBLE per il rate, non fallimenti osservati.

Nei V5 amended le osservazioni dei gate tecnici sostituiscono la duplicazione
semantica di APPLICABILITY; pre-amendment usa il percorso semantico storico.
Nel confronto, states/failure/coverage descrivono la popolazione raw selezionata;
i rate applicano esplicitamente le esclusioni comparative del proprio ledger.
Questi conteggi raw non sono numerator comparativi nascosti.

## 14. BUILD EVIDENCE ANALYTICS

Command PASS non implica coverage completa. COMPLETE richiede coverage OBSERVED
e tutte le required files nel manifest. Il percorso pre-8C buildCoverage rimane
supportato; assenza di manifest e UNAVAILABLE, non COMPLETE.

Una vera esecuzione Build command PASS senza coverage report produce
PASS=1, COMPLETE=0, INCOMPLETE=0, UNAVAILABLE=1. BLOCKED rimane stato Oracle
separato e non viene promosso a coverage eseguita.

## 15. MODE AGGREGATION

Baseline e Multi-Agent hanno popolazioni, ledger e denominatori indipendenti.
Mode filter applicato anche alla summary globale. Il success rate principale
usa gli eligible autonomi; raw/valid convergence e distribuzione legacy
restano proiezioni distinte, con relativi esclusi espliciti.

Test con availability diversa per mode verificano che un valore zero noto
rimanga nel proprio denominator, senza mutuare quello dell'altra modalita.

## 16. CROSS-MODE COMPARISON

comparison.kind = UNPAIRED. Ogni mode espone il proprio aggregate filtrato per
comparability. Nessuna differenza paired, causal attribution o replication-aware
pairing nuova. comparison.v5Pairing = DEFERRED_PHASE_13.

## 17. BUILDPairs / LATESTBYKEY

buildPairs e invariato; il consumer gli passa solo V1-V4. La chiave convenience
resta fixtureId/taskId, category, model, base URL, seed, temperature, topP,
inference timeout osservato.

latestByKey si applica SOLO alle coppie convenience, mai a totalRuns/medie raw.
A timestamp uguale seleziona deterministicamente il runId maggiore. Il test
scrive due artifact legacy validi con timestamp uguale, scambia l'associazione
ai file e verifica identici report e compareTask, mantenendo tutte le 8 righe
raw. La scelta e per identity/timestamp, non per posizione dell'array.
V5 non entra in pairedTasks o compareTask convenience.

## 18. LEGACY V1-V4

Reader e normalizzazione frozen restano invariati. V1 UNKNOWN non e
NOT_COMPARABLE noto, ne false/zero osservato. I report V1 privi di oracleStatus
usano il report ricostruito dal materializer frozen, non una nuova inferenza
analytics. Il test verifica testPassRatePct=100 anche in quel caso.

V2-V4 conservano flag e osservazioni reali. Nessun artifact legacy diventa V5.
La vecchia assertion Oracle V1 che pretendeva metadata duration non-null era
in conflitto con normalizeLegacyV1 gia frozen: ora verifica esattamente null.

## 19. V5 COMPATIBILITY

Provati artifact reali pre-8C, 8C/8D, CREATE, failure senza candidate,
anti-flapping e human override senza candidate. I reader passano dai medesimi
validator frozen. Analytics non riscrive byte degli artifact: verifica
before/after listRuns/getAggregatedMetrics e del fixture pre-8C.

Process patch metrics usano candidate provenance e provenance degli attempt
senza candidate, ownership disgiunta prevista dal contratto. Final patch
metrics usano l'ultimo candidate semantico applicato, non human finalPatch
ne l'ultima rejection tecnica. Applied candidate count non equivale a verified;
verifiedTokens usa candidateVerified autonomo.

## 20. FILE MODIFICATI

Tutti i path sono relativi alla root del repository; nessun commit effettuato.

| File | Simboli / motivo | Metriche e denominator prima/dopo | Test |
|---|---|---|---|
| [analytics.ts](../src/types/analytics.ts) | RunQualityMetrics, PatchGroundingCounts, RunSummary, nuovi Analytics* | Availability nullable e ledger; contratti persisted invariati | Tutte le suite analytics; build |
| [AnalyticsSemantics.ts](../src/analytics/AnalyticsSemantics.ts) | normalizeAnalyticsSummary, aggregateAnalytics, aggregateAnalyticsMode, pooledGrounding, ratio | Nuovo core puro; prima nessun adapter V5, dopo O(m), eligibility e comparability esplicite | 69 test V5/legacy/pure view |
| [TelemetryStorage.ts](../src/telemetry/TelemetryStorage.ts) | listRuns, getAggregatedMetrics, compareTask, readRuns, toSummary, aggregateMode/aggregateLegacyMode, latestByKey, average | V5 incluso; missing esclusi; means observed-only; raw counts non deduplicati; niente pairing V5 | 27 suite frozen/legacy e 5 analytics |
| [AnalyticsView.tsx](../client/src/components/AnalyticsView.tsx) | Solo GroundingRateCell numerator/denominator number-null | Nessuna formula o denominator frontend cambiato | Backend/client build |
| [AnalyticsSemanticsV5.test.ts](../tests/AnalyticsSemanticsV5.test.ts) | Nuova suite dedicata e fixture tramite harness reale | Prove di tutti i nuovi denominator e invarianti | 69 PASS |
| [AnalyticsMetricSemantics.test.ts](../tests/AnalyticsMetricSemantics.test.ts) | Factory/nomi process grounding, comparability e availability fixture | Ripristino fixture obsolete; pooled e verified-token assertion conservate | 6 PASS |
| [AnalyticsMetrics.test.ts](../tests/AnalyticsMetrics.test.ts) | Factory metadata/quality/mode aggiornate ai contratti gia correnti | Nessun cambio formule; quarantena overhead mantenuta | 3 PASS |
| [OracleDurationComparability.test.ts](../tests/OracleDurationComparability.test.ts) | Availability/truncation/profile fixture; assertion V1 frozen | V1 denominator Oracle resta escluso, metadata resta null | 3 PASS |
| [ProcessVsFinalPatchMetrics.test.ts](../tests/ProcessVsFinalPatchMetrics.test.ts) | Availability/comparability delle factory | Nessun cambio formule/assertion process-vs-final | 8 PASS |
| [PHASE_9_FINAL_REPORT.md](./PHASE_9_FINAL_REPORT.md) | Report richiesto | Documentazione dei contratti e delle evidenze | Controllo 28 sezioni / 57 criteri |

## 21. ANALYTICS TEST RESULTS

Comando eseguito dalla root:

```powershell
node --experimental-vm-modules node_modules\jest\bin\jest.js --runInBand --silent --runTestsByPath tests\AnalyticsSemanticsV5.test.ts tests\AnalyticsMetrics.test.ts tests\AnalyticsMetricSemantics.test.ts tests\ProcessVsFinalPatchMetrics.test.ts tests\OracleDurationComparability.test.ts --json --outputFile=<session>\files\phase9-analytics-final.json
```

| Suite | Test | Risultato |
|---|---:|---|
| AnalyticsSemanticsV5 | 69 | PASS |
| AnalyticsMetrics | 3 | PASS |
| AnalyticsMetricSemantics | 6 | PASS |
| ProcessVsFinalPatchMetrics | 8 | PASS |
| OracleDurationComparability | 3 | PASS |
| Totale | 89 | 5 suite PASS, 0 failure, 0 skipped/pending |

Coperti tutti i 50 casi richiesti: success/eligibility/human (1-7,44);
availability numerica e counter reali (8-17,46-49); stati Oracle e rate (18-23);
versioni/CREATE (24-31); comparability/invalid/ledger (32-35,50);
numeric safety/purezza/determinismo (36-40); mode (41-43); Build coverage (45).
Le fixture stale inizialmente non compilavano; dopo gli aggiornamenti sopra
sono verdi. Le prove finali sono state eseguite sull'ultima implementazione.

## 22. FROZEN REGRESSION RESULTS

Stesso runner ESM, --runInBand --silent --runTestsByPath, con queste suite
immutate rispetto alla baseline Phase 9:

- V5 richieste: Phase8DFinalContractClosure, PlannedExecutionV5Persistence,
  Phase8FinalClosure, Phase8CBuildEvidence, StoredRunV5Representability,
  StoredRunV5Materialization, TelemetryStorageV5, ReplayV5, ArtifactV5Invariants,
  ArtifactPersistenceInvariants, VerificationInvariants, PatchProvenanceRuntime,
  OracleAvailabilityRuntime, TerminalStateRuntime, CreateScopeRuntime,
  ReplicationIdentityAssignment, ReplicationIdentityPropagation,
  OutcomeFinalizationSeparation.
- Legacy richieste: TelemetryStorage, TelemetryStorageV2,
  TelemetryStorageOracleDuration, TelemetryStorageLegacyComparability,
  ArtifactSchemaEvolution, ArtifactV3IssueSpecProvenance.
- Ulteriori frozen: RefinementFSMFailureBoundaries, RefinementFSMLimits,
  BuildSyntaxOracleInvariants.

Output verificato: phase9-frozen-final.json nella sessione.

| Gruppo | Suite | Test | Esito |
|---|---:|---:|---|
| V5 richieste | 18 | 259 | PASS |
| Legacy richieste | 6 | 38 | PASS |
| Ulteriori frozen | 3 | 34 | PASS |
| Totale frozen | 27 | 331 | PASS |
| Analytics + frozen | 32 | 420 | PASS |

Zero failure, skipped o pending. Due esecuzioni intermedie sono state
interrotte per completare l'audit prima del run finale: non sono conteggiate
come validazione. Non si dichiara eseguita l'intera suite non selezionata.

## 23. BUILD RESULTS

- npm run build: PASS.
- npm run build:client: PASS, Vite 1505 moduli trasformati.
- git diff --check: PASS.

Nessuna dipendenza aggiunta o tooling installato.

## 24. SOURCE AUDIT

Audit delle famiglie richieste su tipi/core/storage e cinque suite analytics.
Evidenza puntuale file/linea/snippet/classificazione salvata nella sessione
come phase9-source-audit.json. Una riga puo appartenere a piu famiglie:
sono 461 occorrenze-famiglia, NON 461 righe distinte.

| Classificazione | Occorrenze |
|---|---:|
| VALID | 269 |
| LEGACY REQUIRED | 161 |
| TEST ONLY | 31 |
| BUG residui pertinenti | 0 |

Famiglie: zero-default 23, false-default 9, division 14,
truthiness/conditional 259, fallback 151, cast 3, clock constructor 2.
Assenti as any, filter(Boolean), TODO/FIXME, Date.now, Math.random.

Correzioni pertinenti:

- rimozione dell'esclusione upstream di V5;
- missing test/SAST resi null, rispettando prima il report legacy frozen;
- means/percentuali con availability, denominator guard, zero incluso,
  invalid/overflow espliciti;
- precise dimensioni V5 e usage dai record, non da equivalenze con iterations;
- stati Oracle non collassati e applicability non duplicata;
- source grounding unavailable separato da zero opportunita;
- selezione deterministica su timestamp uguali.

Residui VALID: identita zero di somme/conteggi, flag booleani osservati,
discriminanti enum, fallback null di availability, tie-break numerico di sort.
I default iniziali test/SAST di toSummary sono una proiezione intermedia:
normalizeAnalyticsSummary sostituisce ogni campo interessato prima del return;
non sono osservazioni pubbliche missing-to-zero.

LEGACY REQUIRED: normalizer/metadata/writer frozen, inclusi i due new Date
nei soli writer saveLegacyRun/materializeStoredRunV5 e il cast report V1.
Non sono letture dell'orologio nel core analytics.
TEST ONLY: due cast di accesso privato gia presenti e fixture/valori invalidi
deliberati. Le divisioni analytics sono tutte protette: ratio/ledger,
pooled rate, eligible recovery e average con observed.length positivo.

## 25. SCOPE CHECK

| Domanda | Risposta | Evidenza / motivo |
|---|---|---|
| experimentV5.ts changed? | NO | Hash frozen identico |
| RefinementFSM changed? | NO | Hash frozen identico |
| TelemetryStorage persistence changed? | NO | Tutti i metodi persistence identici |
| ArtifactPersistenceInvariants changed? | NO | Hash frozen identico |
| TerminalStatePolicy changed? | NO | Hash frozen identico |
| Oracle runtime changed? | NO | Hash frozen identico |
| Analytics types changed? | YES | analytics.ts: RunQualityMetrics/PatchGroundingCounts nullable, nuovi ledger/view |
| Analytics formulas changed? | YES | AnalyticsSemantics aggregate/ratio/grounding e soli consumer TelemetryStorage: integrazione V5 e observed-only |
| Denominator semantics changed? | YES | AnalyticsMetric/aggregateAnalytics: O(m), eligibility/comparability/esclusioni esplicite |
| Human-Augmented mixed with autonomous success? | NO | Ledger e counter separati |
| Unavailable converted to zero? | NO | View pubblica null; identita delle somme non e un'osservazione |
| Unavailable converted to false? | NO | Flag ignoti null |
| Zero observations excluded? | NO | Parametrizzazione di tutte le 26 metriche |
| V1-V4 semantics changed? | NO | Contratti/materializer frozen; nessuna reinvenzione dei record |
| Frontend semantic rendering changed? | NO | Esattamente due type annotation nullable |
| Pairing implemented? | NO | Solo convenience legacy preesistente; V5 deferred |

Analytics availability/denominator sono corretti anche sulle osservazioni legacy;
questo non modifica il significato o i byte dei loro artifact. Non sono stati
revertiti i delta preesistenti Fasi 1-8 del worktree.

## 26. DEFERRED ITEMS

- PHASE 10.
- PHASE 11.
- PHASE 12.
- PHASE 13.
- PHASE 14.

## 27. COMPLETENESS CHECK

Testo/ordine dei 57 criteri mantenuti dalla richiesta.

| # | Criterion | PASS/FAIL/BLOCKED | Evidence |
|---|---|---|---|
| 1 | StoredRunV5 incluso nelle analytics | PASS | History/summary reali, 69 test dedicati |
| 2 | V1-V4 conservati | PASS | 6 suite legacy / 38 test e tipi frozen |
| 3 | version-aware normalization implementata | PASS | normalizeAnalyticsSummary |
| 4 | totalRuns esplicito | PASS | Report, aggregate e test raw population |
| 5 | eligibility distinta da success | PASS | Failure eligible, token subset separati |
| 6 | comparability rispettata | PASS | Tre stati e comparative exclusions |
| 7 | autonomous success separato da Human-Augmented | PASS | Ledger e roundtrip 8D |
| 8 | raw success count corretto | PASS | Success/failure/zero-success tests |
| 9 | autonomous success denominator corretto | PASS | Terminali conosciuti inclusi FAILED/INFRA |
| 10 | zero-success rate distinta da unavailable rate | PASS | Zero contro null verificati |
| 11 | denominator zero non produce 0% | PASS | ratio e zero-run test |
| 12 | Human-Augmented count separato | PASS | humanAugmentedCount |
| 13 | finalization non retroagisce sul successo autonomo | PASS | Before/after override reale |
| 14 | averages usano solo observed values | PASS | Tutte le 26 metriche parametrizzate |
| 15 | observed zero incluso | PASS | 0/10/null produce media 5 |
| 16 | unavailable escluso | PASS | Denominator 2 su population 3 |
| 17 | all unavailable → unavailable | PASS | value null per tutte le metriche |
| 18 | token availability corretta | PASS | Invocation usage reale unavailable e ruolo senza chiamate |
| 19 | Oracle duration availability corretta | PASS | Flag false escluso; regressioni duration |
| 20 | total duration semantics corretta | PASS | Cumulative autonomo, non somma CPU/wall time |
| 21 | semantic iterations da record semantici | PASS | 1 semantic contro 3 attempts reali |
| 22 | technical attempts da technical records | PASS | technicalAttempts.length |
| 23 | Coder invocation da invocation records | PASS | invocationObserved e counter distinto |
| 24 | Reviewer invocation separata | PASS | reviewerInvocations.length |
| 25 | Oracle states non collapsed | PASS | Tutti i cinque stati parametrizzati |
| 26 | Oracle rates con denominator corretto | PASS | PASS+FAIL, 2 su 5 osservazioni |
| 27 | Build coverage non dedotta dal Build PASS | PASS | Build reale PASS senza manifest |
| 28 | CREATE trattato coerentemente | PASS | Esecuzione CREATE reale |
| 29 | Baseline aggregation corretta | PASS | Ledger per mode e filtro mode |
| 30 | Multi-Agent aggregation corretta | PASS | Traccia anti-flapping e denominatori indipendenti |
| 31 | cross-mode aggregate non-paired documentato | PASS | comparison.kind UNPAIRED, sezione 16 |
| 32 | buildPairs non anticipa Fase 13 | PASS | Corpo invariato, solo input legacy |
| 33 | latestByKey non falsifica raw counts | PASS | 8 righe raw, convenience pair separata |
| 34 | numerators esposti/verificabili dove necessario | PASS | AnalyticsMetric e legacy pair/count fields |
| 35 | denominators esposti/verificabili dove necessario | PASS | Ledger per metrica |
| 36 | exclusions spiegabili | PASS | Cinque ragioni e consistency test |
| 37 | V1 unknown non convertito in zero/false | PASS | Human/role/Oracle unknown null, comparability UNKNOWN |
| 38 | V2-V4 non reinterpretati come V5 | PASS | Counter precisi LEGACY_UNKNOWN |
| 39 | pre-amendment V5 supportato | PASS | Fixture pre-8C dal reader frozen |
| 40 | amended V5 supportato | PASS | 8C/8D reali e 18 suite V5 |
| 41 | nessun NaN | PASS | Invalid observation e ratio guards |
| 42 | nessun Infinity | PASS | Invalid/overflow tests |
| 43 | input non mutato | PASS | Deep-freeze e byte comparison artifact |
| 44 | determinismo | PASS | Repeat aggregate e timestamp tie-break |
| 45 | order independence dove applicabile | PASS | Reverse input e scambio file legacy |
| 46 | zero-run analytics corretta | PASS | Zero population, rate/mean null |
| 47 | test analytics nuovi passano | PASS | 69 nuovi, 89 analytics totali |
| 48 | Fase 8 regression pass | PASS | 18 V5 + 3 ulteriori frozen, 293 test |
| 49 | legacy regression pass | PASS | 6 suite / 38 test |
| 50 | backend build pass | PASS | npm run build |
| 51 | client build pass | PASS | npm run build:client |
| 52 | runtime Frozen Fasi 1–8 non modificato | PASS | Hash e confronto incrementale |
| 53 | persistence/replay non modificati | PASS | 21 metodi storage identici, file frozen invariati |
| 54 | frontend semantics non modificate | PASS | Solo due annotazioni di tipo |
| 55 | pairing non implementato | PASS | Nessun nuovo pairing V5/replication-aware |
| 56 | git diff check pass | PASS | git diff --check exit 0 |
| 57 | nessuna nuova regression | PASS | Matrice finale 32 suite / 420 test PASS |

## 28. FINAL STATUS

57 PASS, 0 FAIL, 0 BLOCKED.

PHASE 9 STATUS: COMPLETE
