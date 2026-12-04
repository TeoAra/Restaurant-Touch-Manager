---
name: Campi scartati nei salvataggi
description: Un campo presente nel modulo e nel database può sparire nella validazione generata dall'OpenAPI.
---

Verificare sempre il contratto di scrittura effettivamente usato dall'endpoint, non solo il modulo e lo schema del database.

**Why:** i validatori Zod generati scartano i campi non dichiarati senza necessariamente restituire un errore. Inoltre TypeScript può accettare un oggetto variabile con proprietà aggiuntive: un controllo tipi riuscito non prova che ogni campo inviato venga salvato.

**How to apply:** quando un salvataggio sembra riuscire ma perde un dato, confrontare payload, OpenAPI, validatore generato e valori passati alla scrittura. Dopo la correzione verificare creazione, modifica, omissione del campo, cancellazione esplicita con `null` e rilettura dopo ricaricamento. Aggiornare il contratto sorgente e rigenerare, mai correggere soltanto i file generati.
