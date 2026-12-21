# Preserve Google Cast OptionsProvider referenced via AndroidManifest meta-data
-keep class com.bingostudio.caller.cast.CastOptionsProvider { *; }
-keepattributes *Annotation*, InnerClasses, Signature, EnclosingMethod

# Preserve Kotlinx Serialization models & generated serializers
-keep,includedescriptorclasses class com.bingostudio.caller.core.** { *; }
-keep,includedescriptorclasses class com.bingostudio.caller.data.BingoApiClient$** { *; }
-keepclassmembers class **$Companion {
    *** serializer(...);
}
-keepclassmembers class * {
    @kotlinx.serialization.Serializable <fields>;
}

# Preserve MediaRouteButton inflated in Compose AndroidView
-keep class androidx.mediarouter.app.MediaRouteButton { *; }
