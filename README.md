# Bande Z (BD FIVEM) — projet éducatif

Ce dépôt est publié à des fins d’apprentissage. Il montre comment relier une ressource FiveM, un hub Node.js et un panneau web avec Socket.IO, puis comment protéger les échanges avec des jetons et du chiffrement de session.

Le développement a été assisté par des outils d’intelligence artificielle, principalement DeepSeek et, dans une moindre mesure, Claude. Le code doit être relu, testé et adapté par un humain avant toute utilisation réelle.

Ce projet est une démonstration éducative de mécanismes de contrôle distant qui peuvent ressembler à certaines techniques associées aux backdoors FiveM. Il ne s’agit pas de Cipher V2, il n’est pas affilié à ce logiciel et cette mention ne constitue pas une identification technique.

## Avertissement d’utilisation

Utilise ce projet uniquement sur un serveur FiveM, un VPS et des ressources que tu possèdes ou pour lesquels tu as une autorisation explicite. Le dépôt contient des exemples d’exécution de commandes Lua/JavaScript, de gestion de chargeurs, de restauration de fichiers et d’export de données. Ces fonctions sont présentes pour expliquer des mécanismes techniques. Elles ne doivent pas être utilisées pour accéder à un serveur tiers, contourner une autorisation ou collecter des données.

Le projet ne contourne pas magiquement les permissions Linux. Les opérations locales ne peuvent réussir que si le processus FiveM ou le service Node possède déjà les droits nécessaires. Dans un VPS correctement configuré, un compte de service limité ne peut pas lire les secrets d’un autre service, écrire dans les ressources protégées ou exporter une base de données. Les scénarios étudiés deviennent possibles surtout lorsque le VPS est mal administré, par exemple lorsqu’un service tourne en root, que des fichiers sont lisibles par tout le monde, qu’un répertoire de ressources est modifiable par un compte non fiable ou qu’une interface d’administration est exposée sans authentification suffisante.

## Ce que contient le dépôt

- hub est le serveur Node.js. Il fournit l’API HTTP, l’authentification, le serveur Socket.IO, la gestion des sessions et la distribution contrôlée des payloads.
- fivem-extension est la ressource FiveM écrite en TypeScript. Elle se connecte au hub, élit un coordinateur avec GlobalState, chiffre les messages et reçoit les commandes autorisées.
- panel est l’interface web React/Vite. Elle se connecte à l’API et au bridge Socket.IO pour afficher les serveurs et leurs événements.
- payloads contient des exemples Lua et JavaScript utilisés par la ressource.
- templates contient les modèles de payload et de bus de communication.
- production contient des modèles de déploiement Nginx et systemd avec des valeurs génériques.
- scripts contient les scripts de préparation, de génération et de test.

Les dossiers node_modules, les fichiers .env, les clés privées et les données runtime ne sont pas versionnés.

## Architecture générale

Le flux normal est le suivant.

    Panneau web
        │ HTTPS / Socket.IO
        ▼
    Hub Node.js
        │ Socket.IO avec authentification par jeton
        ▼
    Ressource FiveM
        │
        ├── coordinateur GlobalState
        ├── chiffrement AES-GCM par session
        ├── suivi de version du payload
        ├── événements d’exécution Lua/JavaScript
        └── gestion de fichiers auxiliaires

Le hub garde ses données de démonstration dans son répertoire runtime. Il vérifie les jetons, crée des sessions avec expiration et refuse les chemins privés lorsqu’ils sont demandés depuis HTTP. Les payloads et les modèles internes ne doivent jamais être servis comme des fichiers publics.

Le panneau utilise l’API HTTP pour la connexion et les serveurs, puis un bridge Socket.IO pour suivre les clients connectés et transmettre les commandes. Le hub et la ressource FiveM dérivent une clé de session et utilisent AES-GCM pour authentifier le contenu des messages. Le jeton de connexion reste différent de la clé de session.

La ressource FiveM possède aussi des mécanismes d’étude plus sensibles. Elle peut demander l’exécution d’un fragment Lua ou JavaScript, vérifier la version du payload, mettre à jour des fichiers auxiliaires et restaurer un chargeur attendu dans une ressource autorisée. Ces mécanismes doivent être considérés comme du code d’administration puissant. Ils ne doivent pas être activés sur une ressource ou un serveur dont tu ne contrôles pas le propriétaire.

## Ce que fait réellement l’application

L’application centralise plusieurs serveurs FiveM dans un seul panneau web. Le panneau ne se connecte pas directement à chaque serveur. Chaque ressource FiveM ouvre une connexion authentifiée vers le hub Node.js, puis le hub relaie les demandes du panneau vers le bon serveur.

Pour chaque serveur connecté, le panneau peut afficher l’état de la connexion, sélectionner le serveur actif, suivre les événements, consulter certaines informations de ressources et envoyer des actions d’administration. Les résultats et la progression reviennent par le même canal Socket.IO.

### Gestion de plusieurs serveurs

1. La ressource FiveM démarre avec un identifiant de serveur et un jeton de connexion.
2. Elle s’authentifie auprès du hub et annonce sa version de payload.
3. Le hub associe cette connexion à l’utilisateur autorisé et conserve son état de session.
4. Le panneau liste les serveurs disponibles et permet d’en choisir un.
5. Le hub chiffre et relaie la commande uniquement à la connexion sélectionnée.
6. La ressource exécute l’action locale, puis renvoie un résultat ou une erreur.

Le panneau peut donc administrer plusieurs serveurs depuis une interface unique, mais il dépend toujours de connexions FiveM déjà installées et autorisées.

### Propagation contrôlée des payloads

Le projet possède un mécanisme de déploiement interne parfois appelé auto-propagation. Ce terme désigne ici la distribution d’un payload et de fichiers auxiliaires vers des ressources FiveM déjà présentes sur des serveurs connectés. Ce n’est pas un ver autonome qui recherche des serveurs sur Internet, et le projet ne se propage pas sans une connexion, un jeton et une commande provenant du panneau.

Selon la commande choisie, le hub peut demander à la ressource FiveM de :

- vérifier la version du payload principal ;
- installer ou mettre à jour le payload principal ;
- synchroniser des fichiers Lua ou JavaScript auxiliaires ;
- vérifier qu’un chargeur attendu est toujours présent ;
- restaurer un fichier manquant dans un chemin de ressource compatible ;
- redémarrer ou recharger la ressource concernée lorsque la configuration l’autorise.

Ces opérations s’exécutent avec les droits du processus FiveM. Elles échouent si le compte de service ne peut pas lire le manifeste, écrire dans le dossier de la ressource ou modifier le fichier demandé. Elles ne contournent pas les permissions Linux et ne doivent être testées que sur des ressources dont le propriétaire a donné son accord.

### Exécution de code à distance

Le panneau peut transmettre des commandes Lua exécutées côté serveur, du Lua exécuté pour un client FiveM ciblé et du JavaScript client prévu par la ressource. Le hub ne lance pas directement le code sur le VPS. Il transmet une commande chiffrée à la ressource FiveM connectée, qui l’exécute dans son propre contexte puis renvoie le résultat.

Le flux est :

    Panneau → API/bridge du hub → socket authentifié → ressource FiveM
    ressource FiveM → résultat, erreur ou progression → hub → panneau

Le code d’exécution possède des délais d’attente et renvoie les erreurs au panneau. Il reste toutefois puissant : une commande acceptée peut lire ou modifier l’état du serveur FiveM selon les fonctions disponibles dans le contexte Lua ou JavaScript. Pour une démonstration, utilise un serveur isolé, désactive les commandes inutiles et limite strictement les utilisateurs autorisés.

### Export et inspection

Certains modules inspectent les ressources, les manifests et les informations de base de données afin de produire un rapport ou un export. Ils n’obtiennent pas de privilèges supplémentaires par eux-mêmes. Leur portée dépend entièrement de ce que le compte qui exécute FiveM peut déjà lire et de ce que le hub autorise.
## Préparer un environnement local

Pré-requis :

- Node.js 20 ou plus récent
- un serveur FiveM local que tu contrôles
- Git, si tu veux versionner le dépôt

Installer les dépendances dans chaque composant :

~~~~text
cd hub
npm install

cd ../fivem-extension
npm install

cd ../panel
npm install
~~~~

Créer la configuration du hub :

~~~~text
cd ../hub
copy .env.example .env
~~~~

Ouvre ensuite hub/.env et génère tes propres valeurs longues et aléatoires. Ne réutilise aucune valeur présente dans un exemple public. Pour un test local, garde l’URL du hub sur 127.0.0.1. Les champs Discord peuvent rester vides si tu utilises seulement le mode prévu par ta configuration.

Lancer le hub :

~~~~text
cd hub
npm run dev
~~~~

Dans un autre terminal, lancer le panneau :

~~~~text
cd panel
npm run dev
~~~~

Le panneau de développement est généralement disponible sur http://127.0.0.1:3100. L’adresse et le port utilisés doivent correspondre à PANEL_ORIGIN et PUBLIC_HUB_URL.

## Construire la ressource FiveM

Configurer les valeurs locales dans fivem-extension/src/config/secrets.ts, puis construire :

~~~~text
cd fivem-extension
npm run build
~~~~

La compilation produit le payload JavaScript dans fivem-extension/dist. Copie cette ressource dans un serveur FiveM de test que tu administres. Utilise server.cfg.example comme base et remplace les valeurs d’exemple par tes propres secrets.

Démarre le hub avant FiveM. Ensuite vérifie les journaux du hub et de la ressource. Un client connecté doit apparaître dans le panneau après l’authentification du socket.

## Déploiement VPS

Le dossier production fournit des modèles, pas une configuration prête à déployer telle quelle.

Avant tout déploiement :

1. Remplace example.invalid par ton propre domaine.
2. Génère de nouveaux secrets dans hub/.env.
3. Configure TLS avec un certificat valide.
4. Utilise un compte Linux dédié au service.
5. Vérifie que le service systemd n’est pas lancé en root.
6. Garde le hub sur une interface privée si le reverse proxy est le seul point d’entrée.
7. Vérifie Nginx avec nginx -t avant de recharger sa configuration.
8. Supprime les exemples et les journaux qui contiendraient des jetons.

Le script d’installation applique des permissions restrictives aux fichiers privés et à .env. Cela ne remplace pas une revue manuelle des propriétaires, des groupes, des ACL, du pare-feu, de SSH et des services exposés.

## Comprendre les permissions VPS

Les fonctions de lecture, d’écriture, de restauration et d’export utilisent les droits du processus qui les exécute. Elles ne deviennent pas possibles parce qu’un mot-clé est envoyé au hub.

Elles peuvent fonctionner dans un VPS mal géré lorsqu’un ou plusieurs points suivants existent :

- le processus FiveM ou Node tourne avec un compte privilégié ;
- le compte de service peut écrire dans les ressources d’autres applications ;
- les secrets sont lisibles par tous les utilisateurs ;
- un socket ou une API d’administration est exposé sur Internet ;
- un proxy transmet des commandes sans vérifier l’identité et le rôle ;
- les sauvegardes ou bases de données appartiennent au mauvais utilisateur ;
- les permissions d’un volume Docker ou d’un partage sont trop larges.

Avec le principe du moindre privilège, des comptes séparés, un pare-feu, TLS, des jetons tournants et des fichiers en 600 ou 700 selon leur usage, ces chemins doivent être refusés. Teste les refus avec un compte de service non privilégié au lieu de tester uniquement avec root.

## Conseils avant une utilisation réelle

- Désactive les commandes Lua/JavaScript dont tu n’as pas besoin.
- N’utilise pas un mot de passe de démonstration.
- Active une authentification forte et un contrôle de rôle.
- Fais tourner chaque service avec son propre utilisateur.
- Place les secrets dans un gestionnaire adapté ou un fichier lisible uniquement par le service.
- Restreins les commandes à une liste explicite.
- Journalise les connexions, les changements de payload et les exports.
- Fais tourner le hub derrière HTTPS et limite les ports publics.
- Renouvelle tous les jetons après un partage du code.
- Vérifie les dépendances avec npm audit et les licences avant redistribution.

## Vérifications rapides

Après nettoyage, ce dépôt ne contient pas les dépendances installées, les clés privées, les comptes runtime ni les fichiers .env. Pour vérifier l’état local :

~~~~text
git status
git ls-files | findstr /I "node_modules .env deploy_key store.json"
~~~~

Le second contrôle ne doit pas afficher de secret versionné.

## Utilisation, forks et responsabilité

Tu peux forker ce dépôt, l’étudier, le modifier, l’améliorer et publier tes propres versions. Tu peux également l’adapter à ton serveur FiveM et partager tes modifications.

Chaque personne qui utilise, modifie ou redistribue le projet est entièrement responsable de son utilisation. Toute utilisation doit rester autorisée par le propriétaire du serveur, du VPS et des ressources concernées. Le projet ne doit pas servir à accéder à un système tiers, à contourner une autorisation ou à collecter des données sans accord.

La vente, la revente, la commercialisation du code ou la vente d’une version dérivée sont interdites sans l’autorisation explicite de l’auteur. Les forks gratuits et les améliorations publiques restent autorisés sous cette condition.

Cette règle est une condition d’utilisation personnalisée et ne remplace pas un texte de licence rédigé ou vérifié par un professionnel. Les licences des dépendances npm restent applicables séparément. L’auteur et les contributeurs déclinent toute responsabilité pour une utilisation non autorisée, une mauvaise configuration d’un VPS ou les modifications apportées par un fork.