# VJ Billing — ProGuard / R8 Keep Rules (Expo SDK 58 / RN 0.88 Release Minification)

# React Native & Reanimated
-keep class com.swmansion.reanimated.** { *; }
-keep class com.swmansion.worklets.** { *; }
-keep class com.facebook.react.** { *; }

# SQLite & SQLCipher JNI bindings (FIX-V740-13)
-keep class expo.modules.sqlite.** { *; }
-keep class net.zetetic.** { *; }
-keep class org.sqlite.** { *; }

# react-native-mmkv v4 (AES-256 Nitro JSI — FIX-V82-8)
-keep class com.tencent.mmkv.** { *; }
-keep class com.reactnativemmkv.** { *; }

# react-native-nitro-modules & react-native-quick-crypto (Nitro JSI — FIX-V82-4)
-keep class com.margelo.nitro.** { *; }
-keep class com.quickcrypto.** { *; }

# WorkManager & Expo Background Task / Notifications
-keep class * extends androidx.work.Worker { *; }
-keep class * extends androidx.work.CoroutineWorker { *; }
-keep class expo.modules.backgroundtask.** { *; }
-keep class expo.modules.taskmanager.** { *; }
-keep class expo.modules.notifications.** { *; }

# Screens & SVG
-keep class com.swmansion.rnscreens.** { *; }
-keep class com.horcrux.svg.** { *; }

# Expo Native Modules
-keep class expo.modules.** { *; }
-keepclassmembers class * extends expo.modules.kotlin.modules.Module { *; }
