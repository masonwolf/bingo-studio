# Preserve Google Cast OptionsProvider referenced via AndroidManifest meta-data
-keep class party.ultimatebingo.caller.cast.CastOptionsProvider { *; }
-keepattributes *Annotation*, InnerClasses, Signature, EnclosingMethod

# Preserve Kotlinx Serialization models & generated serializers
-keep,includedescriptorclasses class party.ultimatebingo.caller.core.** { *; }
-keep,includedescriptorclasses class party.ultimatebingo.caller.data.BingoApiClient$** { *; }
-keepclassmembers class **$Companion {
    *** serializer(...);
}
-keepclassmembers class * {
    @kotlinx.serialization.Serializable <fields>;
}

# Preserve MediaRouteButton inflated in Compose AndroidView
-keep class androidx.mediarouter.app.MediaRouteButton { *; }
