package dev.shinochan.app

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import java.io.IOException
import java.security.GeneralSecurityException
import java.security.KeyStore
import java.security.ProviderException
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

// Small secrets (the door's token), encrypted with a key that stays in the phone's key
// store. The file is the app's own, and no backup takes it (AndroidManifest.xml).
class Keep(context: Context) {
    private val file = context.getSharedPreferences("keep", Context.MODE_PRIVATE)

    // null: never set, or it cannot be read (its key is gone). Either way the page asks for
    // it anew.
    @Synchronized
    fun get(key: String): String? {
        val kept = file.getString(key, null) ?: return null
        return guarded {
            val bytes = Base64.decode(kept, Base64.NO_WRAP)
            val cipher = Cipher.getInstance(CIPHER)
            val secret = secret() ?: return null
            cipher.init(Cipher.DECRYPT_MODE, secret, GCMParameterSpec(TAG_BITS, bytes, 0, IV_BYTES))
            cipher.updateAAD(key.toByteArray())
            String(cipher.doFinal(bytes, IV_BYTES, bytes.size - IV_BYTES))
        }
    }

    // false: not kept, for whatever reason.
    @Synchronized
    fun set(key: String, value: String): Boolean {
        // A second try with a new key: what one that no longer works has locked is lost
        // anyway.
        val sealed = guarded { seal(key, value) }
            ?: guarded {
                store().deleteEntry(ALIAS)
                seal(key, value)
            }
            ?: return false
        return file.edit().putString(key, sealed).commit()
    }

    @Synchronized
    fun remove(key: String) {
        file.edit().remove(key).commit()
    }

    private fun seal(key: String, value: String): String {
        val cipher = Cipher.getInstance(CIPHER)
        cipher.init(Cipher.ENCRYPT_MODE, secret() ?: newSecret())
        // Bound to its name: a value moved under another one does not open.
        cipher.updateAAD(key.toByteArray())
        return Base64.encodeToString(cipher.iv + cipher.doFinal(value.toByteArray()), Base64.NO_WRAP)
    }

    // The ways the key store and a damaged value fail.
    private inline fun <T> guarded(act: () -> T): T? = try {
        act()
    } catch (e: GeneralSecurityException) {
        null
    } catch (e: IOException) {
        null
    } catch (e: ProviderException) {
        null
    } catch (e: IllegalArgumentException) {
        null
    }

    private fun store() = KeyStore.getInstance(STORE).apply { load(null) }

    private fun secret() = store().getKey(ALIAS, null) as SecretKey?

    private fun newSecret(): SecretKey =
        KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, STORE).run {
            init(
                KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                    .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                    .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                    .setKeySize(256)
                    .build(),
            )
            generateKey()
        }

    private companion object {
        const val STORE = "AndroidKeyStore"
        const val ALIAS = "shino-keep"
        const val CIPHER = "AES/GCM/NoPadding"
        const val IV_BYTES = 12
        const val TAG_BITS = 128
    }
}
