// Browser implementations use the same command names and arguments as
// native invoke. Only register commands backed by a real browser capability.
export type Command = (args: Record<string, unknown>) => unknown;
export type Commands = Record<string, Command>;

let commands: Commands | undefined;

export function registerBrowserBackend(handlers: Commands) {
  commands = handlers;
}

export function browserCommand(name: string) {
  return commands && Object.hasOwn(commands, name) ? commands[name] : undefined;
}
