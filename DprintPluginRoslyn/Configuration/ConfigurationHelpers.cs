using Microsoft.CodeAnalysis.Formatting;
using Microsoft.CodeAnalysis.Options;
using System;
using System.Collections.Generic;
using System.Diagnostics.CodeAnalysis;
using System.Linq;
using System.Reflection;

namespace Dprint.Plugins.Roslyn.Configuration;

public static class ConfigurationHelpers
{
    /// <summary>
    /// Value of the new line option that means to use the line endings of the file being formatted.
    /// </summary>
    public const string AutoNewLine = "auto";

    public static void HandleGlobalConfig(ConfigurationResolutionContext context, string configPrefix, string language)
    {
        HandleGlobalConfig(context, configPrefix, new[] { language });
    }

    public static void HandleGlobalConfig(ConfigurationResolutionContext context, string configPrefix, IEnumerable<string> languages)
    {
        if (context.RemoveInt($"{configPrefix}indentWidth", out var indentWidth))
        {
            context.ChangeOption(FormattingOptions.IndentationSize, languages, indentWidth);
            context.ChangeOption(FormattingOptions.TabSize, languages, indentWidth);
        }

        if (context.RemoveBool($"{configPrefix}useTabs", out var useTabs))
        {
            context.ChangeOption(FormattingOptions.UseTabs, languages, useTabs);
        }

        {
            var propertyName = $"{configPrefix}newLineKind";
            if (context.RemoveString(propertyName, out var newLineKind))
            {
                context.ChangeOption(FormattingOptions.NewLine, languages, GetNewLineKind(context, propertyName, newLineKind));
            }
        }
    }

    /// <summary>
    /// Gets if a language is enabled, which it is unless its "enabled" configuration is false.
    /// </summary>
    public static bool HandleEnabledConfig(ConfigurationResolutionContext context, string languageKeyPrefix)
    {
        return !context.RemoveBool($"{languageKeyPrefix}enabled", out var isEnabled) || isEnabled;
    }

    public static void HandlePluginConfig(ConfigurationResolutionContext context, [DynamicallyAccessedMembers(DynamicallyAccessedMemberTypes.PublicProperties)] Type formattingOptionsType, string languageKeyPrefix)
    {
        foreach (var key in context.GetConfigKeys().Where(key => key.StartsWith(languageKeyPrefix)))
        {
            var value = context.RemoveValue(key);
            var formattingOptionsPropertyName = UppercaseFirstChar(key.AsSpan(languageKeyPrefix.Length)); // convert to pascale case

            var propertyInfo = formattingOptionsType.GetProperty(formattingOptionsPropertyName);
            var optionObject = propertyInfo?.GetValue(null, null);
            if (propertyInfo is null || optionObject is null)
            {
                context.AddDiagnostic(key, $"Could not find property on {formattingOptionsType.Name} with name '{formattingOptionsPropertyName}'");
                continue;
            }
            var genericArgumentType = propertyInfo.PropertyType.GetGenericArguments()[0];

            if (value is string)
            {
                var stringValue = UppercaseFirstChar((string)value);
                // an enum value is only taken by its name, since Enum.TryParse would also take a number (ex. "99")
                // or a list of names (ex. "Ignore, Remove"), which can be a value the enum doesn't have
                if (!genericArgumentType.IsEnum)
                {
                    AddMismatchedTypesDiagnostic(key, genericArgumentType, value);
                }
                else if (Enum.IsDefined(genericArgumentType, stringValue))
                {
                    IOption option = (IOption)optionObject;
                    context.ChangeOption(new OptionKey(option), Enum.Parse(genericArgumentType, stringValue));
                }
                else
                {
                    context.AddDiagnostic(key, $"Could not parse string '{(string)value}' to enum: {genericArgumentType.FullName}");
                }
            }
            else if (genericArgumentType != value?.GetType())
            {
                AddMismatchedTypesDiagnostic(key, genericArgumentType, value);
            }
            else if (value is bool)
            {
                HandleOption(key, optionObject, (bool)value);
            }
            else if (value is int)
            {
                HandleOption(key, optionObject, (int)value);
            }
            else
            {
                context.AddDiagnostic(key, $"Unhandled value type: {value?.GetType().Name}.");
            }
        }

        void AddMismatchedTypesDiagnostic(string propertyName, Type expectedType, object? value)
        {
            context.AddDiagnostic(
                propertyName,
                $"Property value was expected to be {expectedType.Name}, but was {value?.GetType().Name}."
            );
        }

        void HandleOption<T>(string propertyName, object optionObject, T value)
        {
            context.ChangeOption((Option<T>)optionObject, (T)value);
        }
    }

    public static IEnumerable<(string, object)> GetResolvedGlobalConfig(OptionSet options, string configPrefix, string language)
    {
        // use the keys HandleGlobalConfig reads so the resolved config can be pasted back in
        // (the tab size isn't configurable on its own, it's always the indent width)
        yield return ($"{configPrefix}indentWidth", options.GetOption(FormattingOptions.IndentationSize, language)!);
        yield return ($"{configPrefix}useTabs", options.GetOption(FormattingOptions.UseTabs, language)!);
        yield return ($"{configPrefix}newLineKind", GetNewLineKindName(options.GetOption(FormattingOptions.NewLine, language)!));
    }

    public static IEnumerable<(string, object)> GetResolvedPluginConfig(OptionSet options, [DynamicallyAccessedMembers(DynamicallyAccessedMemberTypes.PublicProperties)] Type formattingOptionsType, string languageKeyPrefix)
    {
        foreach (var prop in formattingOptionsType.GetProperties(BindingFlags.Public | BindingFlags.Static))
        {
            var optionObject = prop.GetValue(null, null)!;
            var value = options.GetOption(new OptionKey((IOption)optionObject))!;
            yield return (GetPropName(prop, languageKeyPrefix), value);
        }

        static string GetPropName(PropertyInfo prop, string languageKeyPrefix)
        {
            return $"{languageKeyPrefix}{char.ToLowerInvariant(prop.Name[0])}{prop.Name.AsSpan(1)}";
        }
    }

    public static string GetNewLineKind(ConfigurationResolutionContext context, string propertyName, string newLineKind)
    {
        switch (newLineKind)
        {
            case "lf":
                return "\n";
            case "crlf":
                return "\r\n";
            case "auto":
                return AutoNewLine;
            case "system":
                return Environment.NewLine;
            default:
                context.AddDiagnostic(propertyName, $"Unknown new line kind: {newLineKind}");
                return "\r\n";
        }
    }

    private static string GetNewLineKindName(string newLine)
    {
        switch (newLine)
        {
            case "\n":
                return "lf";
            case "\r\n":
                return "crlf";
            default:
                return AutoNewLine;
        }
    }

    private static string UppercaseFirstChar(ReadOnlySpan<char> text)
    {
        // an empty string stays empty so it gets a diagnostic instead of throwing
        if (text.IsEmpty)
        {
            return string.Empty;
        }
        var first = char.ToUpperInvariant(text[0]);
        return string.Concat(new ReadOnlySpan<char>(in first), text[1..]);
    }
}
