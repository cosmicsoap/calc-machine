## Bienvenue dans Calc machine

Calc machine est un tableur **local**. Tout se passe sur votre ordinateur : pas de compte, pas de connexion nécessaire, vos classeurs restent chez vous.

Le guide a son propre onglet en haut de la fenêtre. Pour revenir à votre classeur, cliquez sur le sien. Il se rouvre par **Aide > Guide de Calc machine**, et **Nouveautés** liste ce qui a changé à chaque mise à jour.

### En bref

- Des **formules en français**, avec les noms de fonctions d'Excel : `=SOMME(A1:A9)`, `=SI(B2>10;"oui";"non")`.
- Plusieurs **feuilles** par classeur, et plusieurs classeurs ouverts à la fois.
- La **recherche**, le **tri** et les **filtres**.
- Des **tables** aux colonnes typées, reliées entre elles, avec fiches et vues.
- Des **listes déroulantes**, des bordures, des couleurs, des formats de nombre et de date.
- L'ouverture des fichiers **Excel (.xlsx)**, sans jamais modifier l'original, et l'export vers Excel.
- L'ouverture et l'export des fichiers **CSV**, l'export en **PDF**.
- L'enregistrement automatique, une **copie de sécurité par jour**, et des mises à jour automatiques.

Les raccourcis sont écrits pour Mac (⌘). Sur Windows et Linux, utilisez **Ctrl** à la place de ⌘. La liste complète, écrite pour votre ordinateur, est dans **Aide > Raccourcis clavier** (⌘/).

## Écrire dans les cellules

- Cliquez sur une cellule et tapez : le nouveau contenu remplace l'ancien. **Entrée** valide et descend, **Tab** valide et va à droite, **Échap** annule.
- Pour modifier sans tout retaper, faites un **double-clic** sur la cellule, appuyez sur **F2**, ou utilisez la barre de formule, sous la barre d'outils.
- Après une série de **Tab**, **Entrée** revient sous la première cellule de la ligne : pratique pour remplir un tableau ligne par ligne.
- **⌥ + Entrée** (Alt + Entrée) va à la ligne dans la cellule.
- La case à gauche de la barre de formule montre la cellule active. Tapez-y `D12`, `A1:C5` ou `Feuille2!B3` pour y aller.

### Recopier

Tirez le petit carré en bas à droite de la sélection. Les formules s'adaptent à leur nouvelle place, et une suite comme 1, 2, 3 continue.

### Coller sans mise en forme

**Édition > Coller sans mise en forme** (⇧⌘V) ne garde que les valeurs copiées : les couleurs et le style de la cellule d'arrivée ne changent pas, et une formule est remplacée par son résultat.

### Date du jour

**Insertion > Date du jour** (⌘;) écrit la date d'aujourd'hui dans la cellule, et elle ne changera plus. Pour une date toujours à jour, écrivez `=AUJOURDHUI()`.

### Lignes et colonnes

- Tirez le bord d'un en-tête pour changer une largeur ou une hauteur. Un **double-clic** sur ce bord l'ajuste au contenu.
- Un **clic droit** sur un en-tête permet d'insérer, supprimer ou masquer.
- **Affichage > Figer** garde à l'écran les premières lignes et colonnes quand la feuille défile.

### Notes

**Insertion > Note…** (⇧F2), ou un clic droit sur la cellule, y accroche une note sans changer son contenu. Un petit coin orange la signale, et elle s'affiche au survol de la cellule. Elle suit sa ligne quand vous triez. Les notes et les commentaires des fichiers Excel sont repris, et gardés à l'export comme des notes.

### Fichiers joints à une cellule

**Insertion > Joindre un fichier…**, ou un fichier glissé sur une cellule, y range une copie : un contrat, une photo, un PDF. Un **trombone** marque la cellule. Cliquez dessus pour consulter le fichier, ou survolez la cellule pour en enregistrer une copie ou le retirer. Le trombone devient orange quand l'original a changé, et la bulle propose alors de **mettre à jour la copie**. Le reste marche comme les fichiers joints d'une table.

## Formules

Une formule commence par `=`. Les fonctions portent leur nom français et les arguments sont séparés par des points-virgules.

| Formule | Résultat |
|---|---|
| `=SOMME(B2:B9)` | la somme des cellules |
| `=MOYENNE(B2:B9)` | la moyenne |
| `=NB.SI(C2:C50;"Payé")` | le nombre de cellules qui contiennent « Payé » |
| `=SI(B2>100;"cher";"ok")` | une valeur ou l'autre, selon la condition |
| `=RECHERCHEV(A2;Tarifs!A:C;3;FAUX)` | une valeur trouvée dans un tableau |

- Pendant que vous écrivez une formule, **cliquez sur une cellule** ou tirez sur une plage pour la citer. Chaque plage citée prend une couleur dans la grille.
- Pour citer une autre feuille, écrivez son nom suivi de `!` : `=Janvier!B4`. S'il contient une espace : `='Mes listes'!A2`.
- Le signe `$` garde une ligne ou une colonne fixe quand on recopie : `$B$1`.
- Le bouton **Σ** écrit la somme des nombres au-dessus de la cellule.

Une cellule qui affiche `#####` contient un nombre trop large : élargissez la colonne.

### Donner un nom à des cellules

Sélectionnez des cellules, puis écrivez un nom à la place de leur adresse, dans la case à gauche de la barre de formule : par exemple `taux`. Une formule peut alors dire `=B2*taux`, et écrire `taux` dans cette même case y retourne. **Données > Noms des cellules…** les liste, les modifie ou les supprime. Un nom suit ses cellules quand vous insérez ou supprimez des lignes.

## Liens

Une adresse écrite dans une cellule, comme `https://exemple.fr` ou une adresse de courriel, devient un lien. **Survolez** la cellule pour voir l'adresse, et cliquez dessus pour l'ouvrir ; **⌘ + clic** sur la cellule l'ouvre directement.

**Insertion > Lien…** (⌘K) donne une adresse à une cellule en gardant son texte. Écrivez une adresse, ou des cellules du classeur comme `Feuille2!A1` pour y aller d'un clic. Le crayon de la bulle modifie le lien, la croix le retire. Les liens des fichiers Excel sont repris, et gardés à l'export.

Dans une table, une adresse écrite dans une colonne de texte s'ouvre avec la flèche **↗**.

## Rechercher, trier, filtrer

### Rechercher et remplacer

**Édition > Rechercher et remplacer…** (⌘F) ouvre une barre au-dessus de la grille. Les résultats sont surlignés ; **Entrée** passe au suivant, **⇧ + Entrée** revient au précédent.

- La recherche ignore les majuscules et les accents : « elodie » trouve « Élodie ». Cochez **Majuscules et accents** pour en tenir compte.
- **Toutes les feuilles** cherche dans le classeur entier.
- **Tout remplacer** s'annule en une fois. Les formules ne sont modifiées que si **Formules** est coché, et une valeur refusée par une liste déroulante est laissée telle quelle.
- Les lignes masquées par un filtre sont laissées de côté.

### Trier

Placez-vous dans la colonne à trier, puis **Données > Trier de A à Z** ou **de Z à A**. Tout le tableau suit, et la ligne de titres reste en place si Calc machine la reconnaît.

**Données > Trier la plage…** permet de choisir une deuxième colonne et de dire si la première ligne contient des titres. Un tableau s'arrête à la première ligne ou colonne vide.

### Filtrer

**Données > Filtre** (⇧⌘L) pose un bouton sur chaque titre du tableau. Cliquez dessus pour :

- **cocher les valeurs** à garder, ou en chercher une ;
- choisir une **condition** : contient, supérieur à, entre deux dates…
- trier le tableau selon cette colonne.

Les lignes écartées sont masquées, pas supprimées : le numéro des autres devient bleu. Supprimer, effacer ou mettre en forme ne touche que les lignes visibles.

Après une modification, **Données > Appliquer de nouveau le filtre** met le résultat à jour. **Montrer toutes les lignes** garde les boutons ; **Filtre** les retire. Il y a un filtre par feuille.

## Listes déroulantes

Une cellule à liste montre une petite flèche. Cliquez dessus pour choisir, ou tapez le début du mot : la liste se réduit pendant la frappe. **⌥ + ↓** (Alt + ↓) l'ouvre au clavier.

Pour en créer une, sélectionnez les cellules puis **Données > Liste déroulante…** :

- écrivez les choix, **un par ligne** ;
- ou indiquez les cellules qui les contiennent, par exemple `Listes!A2:A20`. Un choix ajouté dans ces cellules apparaît alors partout ;
- **Refuser les autres valeurs** interdit d'écrire autre chose que les choix de la liste.

La même fenêtre sert à modifier ou à retirer la liste. Copier une cellule, ou tirer sur le petit carré de son coin, emporte sa liste.

### Cases à cocher

Sélectionnez des cellules, puis **Insertion > Cases à cocher**. Un clic sur la case, ou la barre d'espace, la coche ou la décoche ; sur plusieurs cellules sélectionnées, la barre d'espace les change toutes. Le même menu retire les cases.

Une case cochée vaut `VRAI` : `=NB.SI(C2:C50;VRAI)` les compte, et une **couleur automatique** peut barrer les lignes cochées avec la formule `=$C2`.

### Règles de saisie

**Données > Règle de saisie…** limite ce qu'on peut écrire dans les cellules : un nombre, un nombre entier, une date ou un texte d'une certaine longueur, avec des limites. Une autre valeur est refusée, ou seulement signalée, avec le message de votre choix. Ce qui est collé n'est pas vérifié.

## Graphiques

Placez-vous dans un tableau, ou sélectionnez-en une partie, puis **Insertion > Graphique…** ou le bouton de la barre d'outils. Un aperçu montre le résultat pendant le réglage.

- **Données** : la plage à dessiner. Séparez plusieurs plages par un point-virgule, comme `A1:A10;C1:C10`.
- **Titres en première ligne** et **Noms en première colonne** : ces cellules servent de légende et d'étiquettes au lieu d'être dessinées.
- **Une série par ligne** : pour un tableau où chaque ligne est une courbe ou une couleur.
- Un nuage de points prend la première colonne comme position horizontale.

Le graphique se redessine quand les données changent, et leur plage s'agrandit si vous insérez une ligne au milieu. Survolez-le pour lire les valeurs.

- **Déplacer** : glissez-le. **Agrandir** : tirez un bord ou un coin.
- **Modifier** : double-clic.
- **Supprimer** : un clic pour le choisir, puis Suppr.

Un graphique montre 8 séries au plus. Dans un secteur ou un anneau, les plus petites parts au-delà de 8 sont réunies dans « Autres ».

## Tables

Une feuille est une page quadrillée : on y écrit ce qu'on veut, où on veut. Elle convient à un budget, un devis ou un calcul.

Une table est une liste à suivre : contacts, livres, dépenses, candidatures. Chaque ligne est une chose, un livre par exemple, et chaque colonne une information sur elle : son titre, son auteur, la date où vous l'avez lu. Comme elle sait ce que contient chaque colonne, la table :

- propose un calendrier pour les dates, une case à cocher ou une liste de choix, et montre en rouge ce qui ne convient pas ;
- ouvre chaque ligne en **fiche**, plus lisible quand il y a beaucoup de colonnes ;
- garde plusieurs **vues** de la même liste, par exemple « À relancer » ou « Par auteur » ;
- **relie** les listes entre elles : la fiche d'un auteur montre ses livres.

Pour en créer une : **+** à côté de « Feuilles du classeur », puis **Table**. Si vos données sont déjà dans une feuille, placez-vous dedans et choisissez **Données > Créer une table avec ce tableau…** : les types sont devinés et la feuille ne change pas.

### Lignes et colonnes d'une table

- La dernière ligne, marquée **+**, en ajoute une nouvelle dès que vous y écrivez.
- Le **+** à droite des titres ajoute une colonne. Un clic sur un titre ouvre son menu : modifier, trier, filtrer, regrouper, déplacer, masquer, supprimer.
- Les types : texte, nombre, date, case à cocher, choix, choix multiples, lien vers une autre table et fichiers joints. Une valeur qui ne correspond pas au type reste, en rouge.
- Espace coche une case. Copier et coller marchent avec les feuilles et les autres logiciels.

### Liens entre tables

Dans une table « Factures », une colonne de type **Lien vers une ligne d'une autre table** réglée sur « Clients » propose la liste des clients. La fiche d'un client montre alors toutes ses factures, et un nom corrigé dans « Clients » l'est partout.

Le type **Liens vers plusieurs lignes** en accepte autant que voulu : les participants d'une réunion, les livres d'une commande. Un clic dans la liste ajoute ou retire un lien.

### Fichiers joints

Une colonne de type **Fichiers joints** garde des documents avec la ligne : un contrat, une photo. Glissez un fichier sur la ligne pour le joindre, ou cliquez sur **+ Joindre**, qui apparaît dans une case vide au survol. Un clic sur le nom d'un fichier l'ouvre **en consultation seule** : un classeur Calc machine ou Excel et un CSV s'affichent dans un nouvel onglet, le reste avec votre logiciel habituel. C'est une copie verrouillée, ni l'original ni le classeur ne risquent d'être modifiés par erreur. Pour travailler dessus, enregistrez-en une copie.

Calc machine retient, sur votre ordinateur seulement, d'où vient le fichier. Si l'original change ensuite, un **↻** apparaît à côté de son nom : cliquez dessus pour **mettre à jour la copie**. Tout va dans un seul sens, l'original n'est jamais modifié. Si l'original est déplacé, ou si vous ouvrez le classeur sur un autre ordinateur, vous gardez la copie. Un fichier joint avec une version plus ancienne de Calc machine doit être joint de nouveau pour être suivi. Un clic droit, ou Entrée, permet d'en ajouter d'autres, d'en enregistrer une copie ou de les retirer. Ils sont copiés dans le classeur, qui grossit d'autant : 50 Mo au plus par fichier. L'export Excel ou CSV n'en garde que les noms.

### Mettre à jour depuis un fichier

**Données > Importer un fichier dans cette table…** lit un fichier Excel, CSV ou .calc. Choisissez la colonne qui reconnaît une ligne, comme un nom ou un numéro : les lignes déjà là sont mises à jour, les autres ajoutées. Le compte est affiché avant d'importer, et une case vide du fichier n'efface rien.

### Formules de colonne

Cochez **Calculer cette colonne avec une formule** : elle vaut pour toutes les lignes. Les colonnes s'écrivent entre crochets.

| Formule | Résultat |
| --- | --- |
| `[Prix]*[Quantité]` | Un calcul sur la ligne |
| `[Client].[Ville]` | Une valeur de la ligne liée |
| `SOMME([Factures].[Montant])` | Le total de plusieurs lignes liées |
| `SOMME.SI(Factures.Client;[Nom];Factures.Montant)` | Le total des factures de chaque client |

Dans une feuille, une colonne s'écrit avec le nom de sa table : `=SOMME(Factures.Montant)`. Les espaces deviennent des tirets bas.

### Fiches et vues

- **⇧ Entrée**, ou la flèche au début d'une ligne, ouvre sa **fiche** à droite.
- Une **vue** garde ses filtres, ses tris, son regroupement et ses colonnes masquées, sans toucher aux données. Le **+** à côté de son nom en crée une autre, en tableau, en fiches, en calendrier ou en formulaire.
- Le **calendrier** place les lignes à leur date, un mois à la fois, avec la couleur de leur choix. Faites glisser une ligne pour changer sa date, cliquez dessus pour ouvrir sa fiche, et sur le **+** d'un jour pour en ajouter une.
- Le **formulaire** montre les champs l'un sous l'autre pour ajouter des lignes à la suite, sans voir le reste de la table.
- **⌘F** cherche dans la table affichée.

À l'export Excel, une table devient une feuille ordinaire, avec ses valeurs et ses formules.

## Tableaux croisés et tableaux de bord

### Tableau croisé

Un tableau croisé répond à des questions comme « combien ai-je dépensé par poste et par mois ? » sans écrire de formule. Placez-vous dans un tableau ou dans une table, puis **Données > Tableau croisé…** :

- **Lignes** et **Colonnes** : ce qui sert à regrouper, par exemple le poste et la date. Une date se regroupe par jour, mois, trimestre ou année.
- **Calculs** : somme, moyenne, nombre de lignes, valeur la plus petite ou la plus grande, nombre de valeurs différentes. Trois au plus.
- **Montrer** : les valeurs, ou leur part du total, de la ligne ou de la colonne.

L'aperçu suit vos choix. Le résultat se met à jour quand les données changent, et compte les lignes ajoutées juste sous le tableau.

### Tableau de bord

**Insertion > Tableau de bord** crée une page où réunir des **blocs** : tableaux croisés, graphiques, chiffres en grand, listes de lignes et textes. Chaque bloc lit une table, une de ses vues ou les cellules d'une feuille.

- **⋮** modifie un bloc, change sa largeur, le déplace, le duplique ou le supprime. Un double-clic ouvre aussi ses réglages.
- Dans une liste, un clic sur une ligne ouvre sa fiche.
- Pour ne résumer que certaines lignes d'une table, filtrez-les dans une vue, puis choisissez cette vue dans **À résumer**.

À l'export Excel ou PDF, les blocs sont écrits l'un sous l'autre, avec leurs valeurs du moment.

## Mise en forme

- La barre d'outils donne le gras (⌘B), l'italique (⌘I), le souligné (⌘U), la police, la taille, les couleurs, les bordures, la fusion de cellules, l'alignement et le retour à la ligne.
- **€**, **%** et **123** choisissent le format des nombres et des dates ; `,0←` et `,00→` retirent ou ajoutent une décimale. Le format change l'affichage, pas la valeur.
- **Format > Effacer la mise en forme** (⌘\\) remet les cellules à zéro sans toucher à leur contenu.
- La police de base est **Lexend**, comme dans Typing Machine.
- **Affichage > Zoom** agrandit ou réduit la grille (⌘+ et ⌘-), et **Plein écran** lui donne toute la place.
- **Affichage > Thème** passe en mode sombre. **Garder la grille blanche** n'assombrit que le reste de la fenêtre.

### Styles

Un **style** est une mise en forme qui porte un nom. **Format > Styles** en propose six, pour des cellules, des lignes ou des colonnes entières : **Titre**, **En-tête**, **Total**, **Note**, et **Montant** et **Date**, qui ne règlent que l'affichage des nombres.

- **Modifier les styles…** change toutes les cellules qui ont ce style, dans toutes les feuilles.
- **Créer un style avec cette cellule…** reprend la mise en forme de la cellule active et lui donne un nom.
- Une cellule n'a qu'un style. Ce que vous changez ensuite à la main sur une cellule reste, même quand son style est modifié.
- Ce sont les « Styles de cellules » d'Excel : ils sont repris à l'ouverture et gardés à l'export.

### Couleurs automatiques

**Format > Couleurs automatiques…** (ou un clic droit sur une cellule) colore les cellules selon ce qu'elles contiennent, et suit leurs changements.

- Placez-vous d'abord sur une cellule qui a la valeur à repérer, par exemple « Écarté » : la fenêtre propose aussitôt de colorer **toute la ligne** quand cette colonne vaut « Écarté ». Choisissez une couleur, puis **Ajouter**.
- La condition peut porter sur un texte, un nombre, une cellule vide, un doublon ou une date : date passée, aujourd'hui, dans les 7 prochains jours, plus vieille que 30 jours…
- **Chaque cellule** compare les cellules une à une, et propose aussi un **dégradé** ou des **barres** selon la valeur.
- Une formule permet le reste. Écrivez-la pour la première cellule de la plage : `=$B2>$C2`.
- Quand deux règles touchent la même cellule, celle du haut de la liste l'emporte.

Les règles des fichiers Excel sont reprises, et gardées à l'export.

## Feuilles et classeurs

- Les feuilles sont dans le panneau de gauche. **+** en ajoute une, un **double-clic** sur son nom la renomme, et **⋮** montre les autres actions.
- Chaque classeur ouvert a son onglet en haut de la fenêtre. Ils reviennent tous au lancement suivant.

### Enregistrement

Calc machine **enregistre tout seul**, moins d'une seconde après chaque modification. Un classeur sans nom est gardé comme brouillon sur votre ordinateur. **Fichier > Enregistrer** (⌘S) lui donne un nom et un dossier, au format **.calc**. **Fichier > Fichiers récents** liste les derniers fichiers ouverts, avec leur dossier.

**Fichier > Renommer…**, ou un clic sur le nom en haut de la fenêtre, change le nom du fichier sans le déplacer. Ses versions le suivent. **Afficher dans le Finder** (dans l'Explorateur sous Windows) ouvre le dossier où il se trouve.

### Historique des versions

Comme tout s'enregistre au fur et à mesure, Calc machine garde aussi des **versions** de chaque classeur qui a un nom : toutes les dix minutes environ pour les deux derniers jours, puis une par jour pendant deux semaines, puis une par mois pendant un an. Au-delà de 10 Mo, une seule par jour.

**Fichier > Historique des versions…** les montre. Pour celle que vous choisissez, vous voyez ce qui a changé depuis : cellules, lignes, colonnes, feuilles, graphiques et blocs de tableau de bord.

- **Revenir à cette version** remplace le contenu du classeur. L'état actuel est d'abord gardé dans l'historique, pour pouvoir y revenir.
- **Ouvrir une copie** l'affiche comme un nouveau classeur, à côté de l'original, pour en recopier quelques cellules.
- **Garder la version actuelle** lui donne un nom, par exemple « Avant les travaux ». Elle reste jusqu'à ce que vous la supprimiez.

### Sauvegardes de sécurité

**Fichier > Sauvegardes de sécurité…** règle où vont ces versions. Ce sont de vrais fichiers .calc, rangés dans **Documents/Calc machine/Sauvegardes**, un dossier par classeur. Choisissez un autre disque ou une clé USB pour vous protéger aussi d'une panne de l'ordinateur, ou décochez la case pour ne plus en faire.

## Fichiers Excel

**Fichier > Ouvrir…** (⌘O) ouvre aussi les fichiers **.xlsx**. Vous travaillez toujours sur une **copie** : le fichier d'origine n'est jamais modifié. Son nom reste affiché à côté du titre tant que la copie n'est pas enregistrée.

- Les valeurs, les formules, la mise en forme, les volets figés, les filtres, les listes déroulantes, les notes et les règles de saisie simples sont repris.
- La police la plus utilisée du fichier est remplacée par Lexend ; les autres restent.
- Les graphiques à un seul type (colonnes, barres, courbes, aires, secteurs, anneau, points) sont repris avec les couleurs de Calc machine, et gardés à l'export. Les autres, comme les graphiques combinés, ne le sont pas.
- Les images, les tableaux croisés et les macros ne sont pas repris. Si le fichier en contient, Calc machine vous le dit à l'ouverture.

**Fichier > Exporter en Excel** crée un nouveau fichier .xlsx. Les tables et les tableaux de bord y deviennent de simples feuilles, et les fichiers joints n'y sont que des noms : gardez votre classeur .calc pour continuer à travailler.

## Fichiers CSV

Un fichier **.csv** est un tableau en simple texte, que presque tous les logiciels, banques et sites savent produire.

**Fichier > Ouvrir…** (⌘O) montre un aperçu avant l'ouverture. Calc machine devine le séparateur des colonnes et l'écriture des décimales : corrigez-les si l'aperçu n'a pas l'air juste. Le fichier d'origine n'est jamais modifié.

- Les nombres, les montants en euros, les pourcentages et les dates sont reconnus. Décochez **Reconnaître les nombres et les dates** pour tout garder en texte.
- Les codes postaux et les numéros de téléphone gardent leur zéro en tête.
- Un texte qui commence par `=` n'est jamais calculé.

**Fichier > Exporter la feuille en CSV…** écrit la feuille affichée, lignes masquées comprises. Choisissez **Point-virgule** pour Excel en français, **Virgule** pour un logiciel en anglais. Seules les valeurs sont gardées, sans formules ni mise en forme.

## PDF et impression

**Fichier > Imprimer…** (⌘P) met la feuille en pages, puis ouvre la fenêtre d'impression de l'ordinateur. **Fichier > Exporter en PDF…** (⇧⌘P) fait les mêmes pages dans un fichier.

- **Contenu** : la feuille, la sélection ou toutes les feuilles.
- **Taille** : la feuille est réduite pour tenir en largeur, réduite pour tenir sur une page, ou laissée à sa taille réelle, sur plusieurs pages côte à côte s'il le faut.
- **Orientation** : en automatique, le paysage est choisi pour les tableaux larges.
- Les **lignes figées** (Affichage > Figer) reviennent en haut de chaque page, et les lignes masquées par un filtre n'y sont pas.

## Mises à jour

Au lancement, Calc machine regarde s'il existe une nouvelle version. S'il y en a une, il vous propose de l'installer : vos classeurs sont enregistrés, puis l'application redémarre. Rien ne s'installe sans votre accord.

- **Aide > Rechercher des mises à jour…** vérifie tout de suite.
- C'est la seule fois où Calc machine se connecte à internet. Sans connexion, tout le reste fonctionne.

**Aide > Signaler un problème…** prépare un message avec la version et le système, puis ouvre la page du projet sur GitHub, où il faut un compte. Rien n'est envoyé sans vous, et vos classeurs n'y sont jamais joints.

## Licences

Calc machine inclut ces logiciels et polices libres :

- **IronCalc**, moteur de calcul : licences MIT et Apache 2.0
- **Tauri**, fenêtre, installation et mises à jour : licences MIT et Apache 2.0
- **SQLite**, format des fichiers .calc : domaine public
- **marked**, affichage de ce guide : licence MIT
- **Lexend**, police : licence SIL Open Font License 1.1

Ils s'appuient eux-mêmes sur d'autres logiciels libres. Le texte complet de toutes les licences est ci-dessous.
