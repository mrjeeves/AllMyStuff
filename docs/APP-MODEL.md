# AllMyStuff apps as interfaces

[All guides](README.md) · [App definitions and CLI](APP-REFERENCE.md) · [Game rooms](GAMES.md)

[Create, install and share an app](APPS.md) covers the user flow and the
runnable [Studio clock example](APPS.md#try-a-real-service).

An app gives something you made a name and an icon that you and a friend
can open. Start with a web address, a service you run, an installed program
or a tool AMS can render. You can make the app while talking to a friend
and send it directly in that conversation. **Private** keeps it off library
shelves. **Requestable** and **Public** list it for fleets that can reach
yours. See [who can get a copy](APPS.md#fleet-libraries).

There are two ways to build an app. A **glue app** puts the steps to start a
service, connect storage or open an installed client behind one icon. A
**self-contained app** carries its own HTML, styles and scripts. It can work
alone or use an app room to talk to other players. See the
[three examples](../gui/examples/ecosystem/README.md).

Sending an icon gives the recipient the definition. Only an existing resource
relationship or a separate Sharing decision can supply a private service or
folder. A game room has no fleet membership or management rights.
The recipient should see
what opens, whose data they will use and anything they need to install.
For a website, that can be as simple as a link and a recognizable icon.

## One app, different clients

Imagine **Studio library**. A media server already runs on the studio PC.
The owner selects it in Services and makes an app for it. A phone uses its
web interface. An editing workstation can use an installed native client.
Both open the same library under one app name, with one place in the launcher.

The editor can also ask for a shared folder called **Exports**. Someone who
only watches a video needs access to the service. They do not need a mount
of the media library, the Exports folder or access to the rest of the PC.
The server’s own access to media stays on the server.

With **Use mine**, the recipient gets the client description and a reference
to the owner's service. If the app supports both a hosted interface and a
desktop program, the owner can choose which to offer. **Run their own**
gives the recipient an independent copy to set up with their own server and folders.

## Who can share the app

New originals start as Requestable. Other fleets can see the listing
while connected and need approval for each copy. Choose Private to keep
the app within its creating fleet and the fleets it invites directly. Public originals are available
to download from the creating fleet. Recipients of
a connected public app can pass on the original connection details while the
host keeps control of access and capacity. The sharing rule is independent
of how the app connects. See [Fleet libraries](APPS.md#fleet-libraries).

<a name="four-choices-in-create"></a>

## Client and service combinations

For a connected app, identify what opens on the recipient’s device and
which resources it needs. [Create app](APPS.md#create-your-own-app)
walks through the choices for each kind of app.

| App kind | What opens on this device | What AMS connects it to |
| --- | --- | --- |
| Website | A web interface or an interface rendered by AMS | No separate app server required. A shared checklist can use fleet sync directly. |
| Desktop program | A native application registered on this device | No separate app server required. A local editor can optionally open a shared project. |
| Web app on a server | A web UI or an AMS-rendered client | A specific server, such as the media service on the studio PC |
| Desktop program with a server | An approved native client | A compatible server, such as that same media service |

These are **ways to run an app**. One app may offer more than one. Store the
available clients and server requirement separately so adding a web client
to a native app does not create a second app, duplicate its data or change
the owner of its server. A device can remember its preferred compatible
client. If none is available, show what is missing.

Select a primary service on the host. Both clients must understand that
endpoint. Use **Connect** to attach additional
services, mapped folders and companion apps. A separate optional folder
can also provide a shortcut to Files.
The share stays independent of the service. A single sender review can
add the requested grants to an identified fleet using the existing Sharing controls.
Separate hosts save independently. Recipients configure local actions on each computer.

Checklists and chat rooms are built-in tools. A browser client can be a
complete app with no app-specific executable or downloaded script. Opening
an existing website is a different trust decision from rendering a constrained
AMS form. A native AMS window around a form does not turn it into a binary app.

## What belongs where

| Owner | Responsibility |
| --- | --- |
| Apps | Stable identity, client choices, launch behavior, settings, Home cards, requested resources and the reason for each request |
| Services | Find the selected server on its host, check availability and resolve a usable endpoint for this device. The server might already be running. |
| Files & drives | Find a particular file or shared folder by its owner and stable resource ID. Resolve local access on the device that needs it. |
| Sharing | Decide which recipient may use each service or named share. The app invitation can identify a resource, but carries no authority to use it. |
| Networking | Resolve the permitted route. Fleet membership, public rendezvous and peer topology are independent of the client implementation. |

For each resource, describe **who uses it**, **why**, **whether it is
required** and **which operations are needed**. For example, a server might
need the source media while a native client needs to write exports. Show
the real scope of the underlying grant. If a provider cannot enforce the
requested limit, do not silently give the client broader access.

A file share can also deliver an app definition or distribute a package.
Distinguish that from access to the app’s working files. Permission to read
a package never authorizes executing its contents. A package update needs
its own identity and review. A newly changed file in a share must never
become the next program AMS launches just because the filename matches.

## Launch and access

1. Resolve the fleet app on this device. Select a compatible client and
   check its local availability. Keep machine-specific paths, port mappings,
   credentials and client preferences off the shared definition.
2. Match the server and file references to their current providers. A
   matching label, port number on another host or same-named folder is
   insufficient. If a required resource is missing, offer to reconnect it.
   An optional missing folder should disable only the feature that uses it.
3. Show the resolved client, server, folders and drives. Sharing and fleet
   authority determine resource access. Check them again on use. Only the user
   chooses a local executable and whether to automate connections on launch.
4. Open the interface using its declared adapter. Keep program selection
   local and scoped to the installation. Recheck the fingerprint on launch.
   Native programs run with the rights of the OS account.
5. If a host goes offline, retain the app and report the missing dependency.
   Revoking a folder must leave unrelated service access alone. Removing a
   tile must leave the server, files and other users’ access intact.

Fleet apps can inherit existing routes and grants. A Public app might instead
join peers by number through the built-in MyOwnMesh venue or a custom
coordinator. Having that coordinator does not
make it the app’s data server. Hub, Ring and Full Mesh apply when an app
actually forms a peer network. A client connecting to one service needs no
topology picker.

## Implementation boundaries

The v1 connection view supports all four combinations. The example checklist,
service draft and Public room continue to work. Each service connection resolves
one TCP endpoint. A setup can coordinate multiple existing services and
drives, offer required and optional companion apps and wait for an explicit
handoff to external software. See the [Resolve Studio walkthrough](APPS.md#prepare-davinci-resolve-for-a-studio)
for how to share a client and handle a service recommendation. Protocol conversion and provisioning a new server are
outside this format. A ready website opens in a sandboxed frame by default.
The app or the device can prefer the external browser. Native Linux and
Android use the system browser for isolation. A native program
is chosen through the desktop picker or `apps program`, pinned by file digest and started only
by explicit action. The user may need to configure the endpoint in an older
client that does not read the AMS environment variables.

A folder reference opens an existing share through Files. There is no file
API for external programs. An approved drive can be mapped on opening
the app if the recipient enables it. A native drive mapping
is an OS resource visible outside AMS. Review its actual permissions in
Sharing and remove the mapping in Files when finished.

Chat transports the invitation as data. An optional `link` must name the
included app and a route it declares. AMS keeps the destination out of
fleet records and saved launch settings. The final action remains with
the recipient. Reopening a card checks the definition and connections.
An ID alone does not prove who published it.
The browser workspace can check remote HTTP services, but lacks the native
listener needed to map a private service to a local browser address.
Self-contained HTTP apps can opt into the [bounded page reader](APPS.md#where-a-web-app-opens).
The host must authorize the connection each time.
