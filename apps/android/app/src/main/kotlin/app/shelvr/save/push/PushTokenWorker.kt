package app.shelvr.save.push

import android.content.Context
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.Data
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import androidx.work.workDataOf
import app.shelvr.save.ShelvrApplication
import java.util.concurrent.TimeUnit

class PushTokenWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
    override suspend fun doWork(): Result {
        val push = (applicationContext as ShelvrApplication).push
        val revoke = inputData.getStringArray(REVOKE)
        val done = if (revoke != null) push.revokeInBackground(revoke.toSet()) else push.registerInBackground()
        return if (done) Result.success() else Result.retry()
    }

    companion object {
        private const val NAME = "push-token-registration"
        private const val REVOKE_NAME = "push-sign-out-revocation"
        private const val REVOKE = "revoke"
        private const val BACKOFF_SECONDS = 30L

        fun schedule(context: Context) = enqueue(context, NAME, Data.EMPTY, ExistingWorkPolicy.REPLACE)

        fun scheduleRevocation(context: Context, registrations: Set<String>) = registrations.forEach {
            enqueue(context, "$REVOKE_NAME-$it", workDataOf(REVOKE to arrayOf(it)), ExistingWorkPolicy.KEEP)
        }

        private fun enqueue(context: Context, name: String, input: Data, policy: ExistingWorkPolicy) {
            val request = OneTimeWorkRequestBuilder<PushTokenWorker>()
                .setInputData(input)
                .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
                .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, BACKOFF_SECONDS, TimeUnit.SECONDS)
                .build()
            WorkManager.getInstance(context).enqueueUniqueWork(name, policy, request)
        }
    }
}
