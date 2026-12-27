# RobotBuilder

Un banco di lavoro 3D "stile Lego Technic" per progettare meccanismi con fili e pulegge (per esempio mani robotiche a tendini) e vederli muovere con una vera simulazione fisica.

Si costruisce come coi mattoncini: clicchi una faccia e il pezzo ci si appoggia sopra, in qualsiasi direzione. Tutto sta su un reticolo di fori con passo di 8 mm: blocchi, travi forate, perni lisci (cerniera), perni a croce (bloccati), servo standard, ruote, ingranaggi, pulegge, fili, elastici, molle, pistoni e verricelli. La fisica è [MuJoCo](https://mujoco.org) compilato in WebAssembly (`@mujoco/mujoco`, binding ufficiali DeepMind): l'editor genera un modello MJCF e lo simula direttamente nel browser.

## Il mondo

La pagina si apre dentro un mondo 3D in prima persona: ci cammini, ci voli e costruisci dove guardi. È lo stesso progetto della vista da CAD, con la stessa fisica; **Entra nel mondo** in alto e **Vista progetto** nel menu passano dall'una all'altra.

| Comando | Cosa fa |
|---|---|
| W A S D, mouse | Cammina e guardati attorno (due volte W: corri) |
| Spazio, Shift | Salta, cammina piano. Due volte Spazio: vola, poi Spazio sale e Shift scende |
| Tasto sinistro | Posa quello che hai in mano. Tenendolo premuto allunghi un blocco, tiri una trave o ingrandisci una ruota, un ingranaggio o una puleggia |
| Tasto destro | Toglie un quadretto di un blocco, o il pezzo che guardi (Shift: il blocco intero) |
| Tasto centrale | Prende in mano il pezzo che guardi |
| Rotella, 1-9 | Sceglie cosa tenere in mano. **E** apre tutti i pezzi, i colori e i gruppi pronti |
| 0, oppure Q | La mano, sempre in fondo alla barra. Il tasto sinistro prende il pezzo che guardi, il destro tutta la macchina. Con la mano non si rompe niente. Q la mette via |
| Con un pezzo in mano | Resta dov'è finché non guardi altrove, poi segue lo sguardo e si appoggia da solo a facce e fori. Clic lo lascia, tasto destro annulla. Un servo si porta dietro quello che ha sull'albero |
| G | Prende al volo il pezzo che guardi, senza cambiare attrezzo (con Shift tutta la macchina) |
| R | Gira in orizzontale il pezzo che tieni o che guardi (Shift: al contrario). Servo, ruote, rampe e calamite si girano anche prima di posarli |
| T | Lo ribalta in verticale, sempre rispetto a come lo stai guardando |
| R tenuto + mouse | La vista si ferma e il mouse gira il pezzo: di lato gira, su e giù ribalta |
| Rotella, frecce | Con un pezzo in mano: la rotella inclina una trave di 15° alla volta e ruota di lato gli altri pezzi, le frecce girano e ribaltano |
| V | Prende in mano una copia del pezzo (con Shift, di tutta la macchina) |
| K | Mette nel garage la macchina che guardi |
| F | Impostazioni del pezzo che guardi, di fianco alla scena: misure, colore, peso, modello, limiti dei perni, fili |
| Z | Annulla |
| F mentre tiri un filo | Finisce il filo |
| Trascinare con il Filo | Tieni premuto su un punto e rilascia su un altro. Su una fila di anellini li infila tutti |
| Mano (0) su un filo | Il sinistro prende il punto più vicino, o ne crea uno nuovo lì, e un altro clic lo lega dove guardi. Il destro lo toglie, R passa dall'altra parte di una puleggia |
| Mano (0) su un capo del filo | Il sinistro lo sposta: se guardi una puleggia ci gira attorno e resta in mano. Il destro (o T con il capo in mano) lo allunga, un punto a ogni clic, e F finisce |
| P | Prova la macchina, e di nuovo P per tornare a costruire |
| C, H, M, Esc | Torna al modello, mostra i primi passi, suoni, menu |

Si costruisce ovunque sul prato, senza pareti né basi forate. Travi e servo partono da qualsiasi faccia, anche dal fianco di una trave. Tutto si attacca a quello che tocca: con un perno dove due fori combaciano, con la colla (il bordo verde) in tutti gli altri casi. Per far girare un pezzo si clicca il suo foro con il **Perno liscio**. Mentre tieni un pezzo, sotto al mirino leggi a cosa si attaccherà, e se il posto è occupato si sposta da solo in quello libero più vicino. In basso compaiono solo i tasti che servono in quel momento. Guardando un pezzo che nulla tiene a terra compare "non attaccato, cadrà". I progetti fatti quando c'era la parete si aprono con un sostegno di blocchi al suo posto.

**Fili.** Con il Filo clicchi i punti in ordine e finisci con F, o cambiando attrezzo. Quando guardi una trave i suoi anellini si illuminano, e prendi quello che guardi da qualsiasi lato. Per infilarne una fila bastano il primo e l'ultimo, con due clic o trascinando da uno all'altro: il filo passa in tutti quelli in mezzo, e un clic destro toglie l'intera fila. Prima di ogni clic vedi il percorso che farà davvero, archi sulle pulegge compresi, e attorno a una puleggia si dispone da solo dal lato in cui si appoggia (non sui giunti, dove il lato decide il verso in cui piegano). Se trova un blocco in mezzo ci gira attorno, e se proprio non può c'è scritto. Con un punto solo il filo ti aspetta finché non riprendi l'attrezzo. Nelle impostazioni (F) i numeri si trascinano col mouse e il destro li toglie.

Un filo già teso si riprende da un capo. Con la mano il sinistro lo stacca e lo porta altrove: passando su una puleggia ci gira attorno e il capo resta in mano, finché non lo leghi. Il destro lo allunga invece da dove finisce, con tutti i punti che vuoi, e lo stesso fa T mentre lo guardi con il Filo in mano. L'intera modifica è un solo passo per Z. Si lega anche a palle, birilli e servo, e con "Filo in più" nelle impostazioni resta lento di quanti millimetri vuoi.

### La prova

| Comando | Cosa fa |
|---|---|
| R F, T G, Y H… | Ogni motore ha due tasti, avanti e indietro, scritti sulla sua scheda in basso. Se ne possono tenere premuti più insieme. Si cambiano nelle impostazioni del motore (F), dove c'è anche **Scatta e torna indietro** |
| Shift + tasto | Il motore va alla sua velocità massima |
| Rotella | Muove il motore scelto (1-9) |
| V | Accende e spegne la calamita (B, N, Z per altre calamite) |
| E | Sali sulla macchina che guardi, e di nuovo E per scendere |
| Invio | Ricomincia subito la prova da capo, anche stando a bordo |
| Tasto sinistro | Afferra un pezzo, un altro clic lo lascia. La rotella lo avvicina o allontana |
| Tasto destro | Congela a mezz'aria il pezzo che tieni o che guardi, di nuovo destro lo libera |
| X | Rallentatore |

**Alla guida.** Una macchina con ruote montate su motori che girano di continuo (N20, TT) si guida con W A S D, senza decidere quale motore gira da che parte: il verso di ognuno si ricava da com'è montato, e si sterza come un carro armato. Shift dà tutta la velocità, C passa dalla vista da dietro a quella dal sedile, la rotella avvicina la vista, Spazio suona il clacson. Gli altri motori tengono i loro tasti.

**Ruote.** Ce ne sono cinque misure, da 24 a 88 mm. Tenendo premuto mentre ne posi una la ingrandisci guardando in su o di lato, la rimpicciolisci guardando in giù, e la misura resta nella barra per le prossime. Sul prato R la gira e T la sdraia. Su un albero o un foro la direzione la decide lui, quindi lì R e T girano il motore o il pezzo che la porta. Sull'albero di un motore girano con lui, su un foro girano libere. Quando ne monti una la macchina si alza da sola quanto serve per poggiarci sopra.

**Pulegge.** Da 8 a 48 mm: tieni premuto mentre ne posi una per cambiare misura. In prova girano col filo che ci passa, e così il tamburo del verricello. Per far passare un filo tra due pulegge vicine clicca nello spazio in mezzo: in prova ci resta dentro e si appoggia a quella verso cui tira. Puoi anche cominciare un filo da una puleggia: leghi prima un capo e poi l'altro.

**Cinghie.** Con il Filo clicchi una puleggia, poi le altre, poi di nuovo la prima (o F): il filo si chiude ad anello. In prova se gira una girano tutte, e i giri dipendono dalle misure: la piccola ne fa di più, la grande ha più forza. Una puleggia sull'albero di un motore gira con lui (per metterla lì basta guardare il motore, da qualsiasi lato, e vale anche per ruote, ingranaggi e travi), una in mezzo a una ruota o a una trave imperniata la fa girare. Con la mano sulla cinghia il sinistro la porta su un'altra puleggia, il destro la toglie da quella, R la incrocia, e allora le due girano al contrario una dell'altra. Si può anche tirare una puleggia con la mano durante la prova. Le pulegge devono girare nello stesso verso, la cinghia non slitta e attraversa i pezzi che trova.

**Ingranaggi.** Quattro misure, da 16 a 64 denti. Accanto a un altro ingranaggio prendono da soli la misura che ingrana. Due che si toccano girano al contrario, nel rapporto dei loro denti: un piccolo che ne muove uno grande lo fa girare più piano e con più forza. Quelli sullo stesso perno girano insieme, e la guida con W A S D tiene conto di tutto il treno.

**Molle e pistoni.** Si montano con due clic, tra due punti qualsiasi. La molla vuole restare lunga com'era: spinge se la schiacci, tira se la allunghi, e nelle impostazioni scegli quanto è dura. Il pistone ha due tasti: si allunga fino a 1,6 volte e si accorcia di un terzo. Attraversano gli altri pezzi, contano solo i due capi.

**I fili toccano le cose.** In prova un filo teso si piega sugli spigoli, spinge quello che incontra e, se la forza basta, lo sposta o lo butta giù: lega una cassa a un paletto, trascinala attorno a dei birilli e il filo li falcia. Un filo molle cade, si piega come una corda, si appoggia e non spinge niente. Si spegne filo per filo nelle impostazioni (F), con "Tocca le cose che incontra". I fili non si toccano tra loro, e attraversano una trave solo passando da un suo foro.

**Verricelli.** Avvolgono il filo finché c'è qualcosa da tirare e si fermano da soli a fine corsa. Su un carico sciolto, come una cassa appesa, tirano con poco più del suo peso, così non lo sbattono contro la puleggia. Un meccanismo, come un dito, ha invece tutta la forza.

**Calamita.** Una piastra che si attacca ai pezzi come un blocco. Accesa con V attira le cose sciolte entro circa 3 cm e le tiene finché non la spegni.

Nell'inventario, sotto **Parco giochi**, ci sono casse, cassette, una palla, birilli e una rampa. A parte la rampa restano liberi, e una macchina li può spingere, alzare o buttare giù. Le casse hanno i fori, quindi ci si può fissare una trave. La rampa sale nella direzione in cui guardi e con F se ne cambiano lunghezza e altezza. **Parco giochi** nel menu apre un prato con una gru già pronta, un ponte, i birilli e le casse.

### Garage

K salva la macchina che guardi (o la più vicina) in **Il mio garage**, in cima ai pezzi (E). Da lì un clic te la mette in mano in qualsiasi prato e in qualsiasi sfida: la giri con R e la posi dove guardi. Si può rinominare e togliere. Il garage si salva come i progetti.

### Costruisci con me

Dal menu (Esc): una macchinina da guidare, una gru a filo, un camion ribaltabile, una gru con la calamita, una catapulta e un braccio robot, da montare un pezzo alla volta. Il prossimo pezzo è una sagoma azzurra nel punto in cui va, con quello giusto già in mano; una freccia la indica se è fuori dallo schermo. Z annulla, H chiude la guida. La prima volta è il pulsante verde del menu a portarti lì.

### Sfide

Nel menu ci sono nove sfide: buttare giù una torre, fare gol, fare strike, alzare una cassa, posarla su un tavolo, tirarla fuori da un deposito, parcheggiare in cima a una rampa, lanciare una palla lontano, guidare sotto tre porte. La scena è già pronta, si costruisce la macchina e contano solo i motori. Vincere vale una stella, farlo in fretta o lontano due o tre; il record resta salvato nel browser. **H** mostra, con le stesse sagome, una macchina che ci riesce (la tua viene messa da parte e Z la riporta). Nelle sfide alla guida il tuo giro migliore torna come un fantasma azzurro, e a ogni porta leggi quanto sei avanti o indietro.

Riaprendo una sfida ritrovi la macchina che avevi lasciato lì. **Ricomincia da capo** la rimette com'era all'inizio, e Z annulla.

### Comandi

Se il browser non permette di catturare il mouse, si trascina per guardarsi attorno e il clic breve costruisce. L'elenco completo dei tasti è nel menu, in **Tutti i tasti**.

**Dal telefono** si gioca con le dita. La levetta cammina e guida, trascinare sulla scena guarda attorno, un tocco posa il pezzo dove tocchi, tenere premuto e trascinare allunga blocchi e travi, ingrandisce le ruote e con la mano porta i pezzi. Gira, ribalta, rompi, impostazioni, prova e gli altri tasti sono bottoni sullo schermo. I comandi cambiano da soli: basta toccare, o muovere il mouse.

### Salvataggi

Ogni modifica resta subito nel browser e va al server appena possibile: se la rete manca, il gioco riprova da solo. In **I miei progetti** ogni progetto ha la sua foto, si rinomina con un clic sul nome e, se lo elimini per sbaglio, lo rimetti.

**Grafica.** Il sole scalda la scena e fa ombre morbide, le colline sfumano nel cielo, i pezzi hanno spigoli smussati e materiali diversi (plastica, metallo, gomma, legno). Dietro le colline c'è un lago. In **Altro**, nel menu, la voce **Grafica** ha quattro scelte: Automatica, Alta, Media e Leggera. Automatica parte da Alta (da Media sul telefono) e, se il dispositivo fatica, scende da sola finché il gioco non è fluido. Gli oggetti fermi non pesano sulla fisica finché qualcosa non li tocca.

## Come si usa la vista progetto

| Attrezzo | Tasto | Cosa fa |
|---|---|---|
| Mano | V, 1 | Seleziona e sposta; in simulazione trascina i pezzi. Frecce e Pag↑/Pag↓ spostano di un foro, R ruota, Ctrl+D duplica |
| Blocco | C, 2 | Clic sul terreno o su una faccia di un altro pezzo: il blocco ci si appoggia. Trascina per farlo lungo o a piastra, clic destro lo toglie |
| Trave | B, 3 | Clic su un foro, clic sul punto finale. La trave si stende sul piano della faccia cliccata e nasce imperniata al foro di partenza |
| Perno | P, 4 | Unisce il pezzo cliccato con quello dietro. Clic su un perno esistente per cambiarne il tipo |
| Servo | M, 5 | Scegli il modello e clicca un foro: il corpo si appoggia lì, l'albero esce verso di te. Quello che metti sull'albero gira con lui |
| Puleggia | U, 6 | Rinvio su cui il filo si avvolge |
| Filo | F, 7 | Clic in sequenza su fori, anellini e pulegge (dal lato in cui deve passare). Se parte da un verricello è motorizzato. Nella barra in alto diventa elastico, molla o pistone |
| Verricello | W, 8 | Motore che tira un filo, comandato da uno slider. Può montare uno dei servo standard |
| Gomma | X, 9 | Toglie quello che clicchi |

Spazio avvia/mette in pausa la simulazione, Ctrl+Z annulla, tasto destro ruota la vista. I fili si colorano in base alla tensione e un filo lasco viene segnalato.

### Tutorial guidato

Il pulsante **Tutorial** in alto apre un progetto nuovo e ti fa costruire un piccolo braccio in otto passi: blocco, misura, servo, trave, simulazione, copia speculare, sequenza di pose. Ogni passo si accorge da solo quando l'hai fatto, e **Fallo tu** lo esegue al posto tuo.

### Strumenti da CAD, resi facili

Idee prese dai CAD veri (SolidWorks e simili), ridotte a un clic.

- **Selezione multipla**: Shift+clic aggiunge o toglie un pezzo, doppio clic prende tutto ciò che è attaccato, Ctrl+A tutto. Trascini un pezzo e si muove l'intera selezione.
- **Frecce colorate** sul pezzo scelto: tirane una e il pezzo scorre solo lungo quell'asse, a scatti di un foro.
- **Piastrine** sulle facce di un blocco: tirale per allungarlo o accorciarlo, senza toccare i numeri.
- **Ripeti**: N copie in fila a destra, in alto o verso di te, con il passo in fori. Vengono copiati anche perni, pulegge, verricelli e fili.
- **Specchia**: la copia speculare (mano destra e mano sinistra), con i servo che girano al contrario.
- **Duplica** (Ctrl+D) e **Nascondi** (H, Shift+H mostra tutto) per lavorare dentro un modello affollato.
- **Numeri al volo, come in Fusion 360**: mentre disegni una trave scrivi i fori, Tab per l'angolo, Invio. Lo stesso mentre tiri una freccia, una piastrina o un blocco nuovo. Tab porta ai campi del pannello, Invio conferma e torna alla scena, la rotella cambia il valore.
- **Unisci** (J): clicca un foro di una trave, poi il foro di destinazione. La trave ci va da sola, anche su un altro piano, e viene imperniata.
- **Percorso dei fili a nodi**: un filo selezionato mostra i suoi punti numerati. Trascini un numero su un altro foro, anellino o puleggia per spostarlo, trascini un + per aggiungere un passaggio, clic destro lo toglie. Mentre disegni, accanto al mouse c'è scritto cosa farà il clic e Backspace toglie l'ultimo punto.
- **Albero**: nel pannello, cosa è attaccato a cosa partendo dal terreno, con il tipo di unione. Si aggiorna a ogni modifica e un clic seleziona il pezzo.
- **Sequenza**: Riproduci diventa Pausa, Stop riporta alla prima posa.
- **Anellini facili**: con il Filo basta puntare di fianco a una trave e l'anellino più vicino si aggancia da solo; tutti gli anellini di quella trave si illuminano.
- **Schede a destra**: Pezzo, Comandi, Albero, Libreria, Distinta. Gli avvisi restano sempre visibili in basso.
- **Libreria**: gruppi pronti (servo con leva, braccio a due servo, dito con elastici, dito a cinghia) inseriti accanto al modello con un clic.
- **Mano: Sposta o Ruota**: la barra in alto a sinistra (o il tasto `Q`) sceglie cosa mostra la Mano. In Sposta ci sono frecce e piastrine, in Ruota tre anelli: tiri un anello nel verso in cui vuoi girare (15° per le travi nel loro piano, quarti di giro per il resto) e puoi scrivere i gradi. Se il pezzo finirebbe nel muro o nel pavimento viene spostato fuori. In alternativa `Shift` + tasto destro trascinato accanto a una freccia. `R` e i pulsanti in scheda fanno lo stesso, anche per pulegge e verricelli.
- **Selezione a riquadro** (`Shift` + trascina nel vuoto), **copia e incolla** (`Ctrl+C`, `Ctrl+V`) e **nomi dei pezzi**, che compaiono nell'albero.
- **Peso di prova** su un blocco, per simulare un carico, e **picco di coppia** di ogni servo durante la prova.
- **Metro** (T): due clic e leggi la distanza in millimetri e in fori.
- **Baricentro**: il punto giallo e il peso totale, per capire se il robot si ribalta.
- **Distinta pezzi**: quanti pezzi di ogni tipo servono e quanto filo, scaricabile in CSV. Un clic su una riga seleziona quei pezzi.
- **Controllo interferenze**: un avviso se due pezzi occupano lo stesso spazio; cliccalo e li evidenzia.
- **Sequenza di pose**: salva due o più posizioni degli slider e il robot le ripete in ciclo.
- **STL**: File, Scarica STL, per stampare in 3D travi e blocchi.

### Regole del gioco

- **I blocchi si incollano** a quello che toccano: altri blocchi, il terreno, il corpo di un servo. Una spunta sul blocco toglie la colla, per i pezzi che devono muoversi accanto ad altri.
- **Le travi non si incollano**: si uniscono coi perni. Perno liscio = cerniera, perno a croce = bloccato.
- **Ogni blocco ha un foro su tutte le facce**: è il raccordo per passare da un piano all'altro (una trave in piedi, una in piano, una di taglio).
- **Un servo fa girare ciò che sta sul suo albero**, trave o blocco, con la coppia, la velocità e la corsa del modello scelto.

### Servo in libreria

| Modello | Coppia | Velocità | Corsa | Peso |
|---|---|---|---|---|
| SG90 | 1,8 kg·cm | 0,10 s/60° | 180° | 9 g |
| MG90S | 2,2 kg·cm | 0,10 s/60° | 180° | 13 g |
| MG996R | 11 kg·cm | 0,14 s/60° | 180° | 55 g |
| DS3218 | 20 kg·cm | 0,16 s/60° | 270° | 60 g |
| DS3235 | 35 kg·cm | 0,13 s/60° | 270° | 60 g |

I dati stanno in `SERVO_MODELS` in `src/model.js`: per aggiungere un modello basta una riga.

## Sviluppo

```sh
npm install
npm run dev        # editor su http://localhost:5173
npm run check      # simulazione di prova degli esempi, senza browser
npm run check:sfide # ogni sfida si può vincere, e non si vince da sola
npm run build      # build statica in dist/
npm run artifact   # build per la pagina claude.ai (artifact/)
```

Struttura: `src/model.js` (documento, reticolo, libreria dei pezzi), `src/mjcf.js` (documento → MJCF), `src/physics.js` (MuJoCo WASM), `src/rope.js` e `src/strands.js` (il corpo dei fili: dove si piegano e cosa spingono), `src/cord.js` (la corda che si vede), `src/rods.js` (molle e pistoni), `src/scene.js` (three.js), `src/app.js` (attrezzi e interfaccia), `src/storage.js` (salvataggio progetti: `keep` nel browser, `push` sul server, `createSaver` riprova), `src/touch.js` (comandi a tocco), `src/pictures.js` (foto dei progetti).
