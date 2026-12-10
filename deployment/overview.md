Wrapper plugin that formats C# and Visual Basic code via [Roslyn](https://github.com/dotnet/roslyn).

Formats .cs and .vb files.

## Install and setup

In your project's directory with a dprint.json file, run:

```shellsession
dprint add roslyn
```

This will update your config file to have an entry for the plugin. Then optionally specify a `"roslyn"` property to add configuration:

```jsonc
{
  "roslyn": {
    // roslyn's config goes here
  },
  "plugins": [
    "npm:@dprint/roslyn@x.x.x"
  ]
}
```
