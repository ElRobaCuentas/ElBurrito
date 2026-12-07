package com.burritodriverapp

import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.AtomicFile
import android.util.Base64
import com.facebook.react.ReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.uimanager.ViewManager
import org.json.JSONObject
import java.io.File
import java.io.FileNotFoundException
import java.security.KeyStore
import java.security.MessageDigest
import javax.crypto.KeyGenerator
import javax.crypto.Mac
import javax.crypto.SecretKey

class PilotPinPackage : ReactPackage {
  override fun createNativeModules(context: ReactApplicationContext): List<NativeModule> = listOf(PilotPinModule(context))
  override fun createViewManagers(context: ReactApplicationContext): List<ViewManager<*, *>> = emptyList()
}

class PilotPinModule(private val context: ReactApplicationContext) : ReactContextBaseJavaModule(context) {
  private companion object {
    const val ALIAS = "piloto.pin.v1"
    const val MAX_FAILURES = 5
    val mutex = Any()
  }

  override fun getName() = "PilotPin"
  override fun getConstants(): Map<String, Any> = mapOf(
    "lab" to BuildConfig.PILOT_LAB,
    "labUsb" to BuildConfig.PILOT_LAB_USB,
  )

  private fun encode(bytes: ByteArray) = Base64.encodeToString(bytes, Base64.NO_WRAP or Base64.URL_SAFE)
  private fun file(uid: String): AtomicFile {
    val suffix = encode(MessageDigest.getInstance("SHA-256").digest(uid.toByteArray()))
    return AtomicFile(File(context.noBackupFilesDir, "piloto-pin-$suffix"))
  }

  private fun read(uid: String): JSONObject? = try {
    JSONObject(String(file(uid).readFully(), Charsets.UTF_8))
  } catch (_: FileNotFoundException) { null }

  private fun write(uid: String, state: JSONObject) {
    val file = file(uid)
    val stream = file.startWrite()
    try {
      stream.write(state.toString().toByteArray(Charsets.UTF_8))
      file.finishWrite(stream)
    } catch (error: Exception) {
      file.failWrite(stream)
      throw error
    }
  }

  private fun digest(uid: String, pin: String, create: Boolean): ByteArray {
    require(pin.matches(Regex("[0-9]{4}")))
    val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
    val key = (store.getKey(ALIAS, null) as? SecretKey) ?: run {
      check(create)
      KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_HMAC_SHA256, "AndroidKeyStore").run {
        init(KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_SIGN).build())
        generateKey()
      }
    }
    return Mac.getInstance("HmacSHA256").run {
      init(key)
      doFinal("$uid\u0000$pin".toByteArray(Charsets.UTF_8))
    }
  }

  private fun operation(promise: Promise, block: () -> Any?) = synchronized(mutex) {
    try { promise.resolve(block()) }
    catch (_: Exception) { promise.reject("pin/storage", "No se pudo acceder al PIN local.") }
  }

  @ReactMethod
  fun status(uid: String, promise: Promise) = operation(promise) {
    val state = read(uid)
    when {
      state == null -> "missing"
      state.getBoolean("revoked") -> "revoked"
      state.getInt("failures") >= MAX_FAILURES -> "limited"
      else -> "locked"
    }
  }

  @ReactMethod
  fun setRevoked(uid: String, revoked: Boolean, promise: Promise) = operation(promise) {
    read(uid)?.let { write(uid, it.put("revoked", revoked)) }
    null
  }

  @ReactMethod
  fun configure(uid: String, pin: String, promise: Promise) = operation(promise) {
    check(read(uid)?.getBoolean("revoked") != true)
    write(uid, JSONObject().put("digest", encode(digest(uid, pin, true))).put("failures", 0).put("revoked", false))
    null
  }

  @ReactMethod
  fun verify(uid: String, pin: String, promise: Promise) = operation(promise) {
    val state = checkNotNull(read(uid))
    if (state.getBoolean("revoked")) return@operation "revoked"
    val failures = state.getInt("failures")
    if (failures >= MAX_FAILURES) return@operation "limited"
    val matches = MessageDigest.isEqual(Base64.decode(state.getString("digest"), Base64.URL_SAFE), digest(uid, pin, false))
    val next = if (matches) 0 else failures + 1
    write(uid, state.put("failures", next))
    if (matches) "unlocked" else if (next >= MAX_FAILURES) "limited" else "incorrect"
  }
}
