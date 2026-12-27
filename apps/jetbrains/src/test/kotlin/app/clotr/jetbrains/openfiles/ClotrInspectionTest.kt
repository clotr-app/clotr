package app.clotr.jetbrains.openfiles

import com.intellij.codeInsight.daemon.DaemonCodeAnalyzer
import com.intellij.codeInsight.daemon.impl.DaemonCodeAnalyzerImpl
import com.intellij.lang.annotation.HighlightSeverity
import com.intellij.codeInspection.InspectionManager
import com.intellij.codeInspection.ProblemHighlightType
import com.intellij.codeInspection.ProblemsHolder
import com.intellij.openapi.vfs.LocalFileSystem
import com.intellij.testFramework.PlatformTestUtil
import java.util.concurrent.atomic.AtomicReference
import kotlin.concurrent.thread
import com.intellij.notification.Notification
import com.intellij.notification.Notifications
import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.application.WriteAction
import com.intellij.openapi.ide.CopyPasteManager
import com.intellij.openapi.ui.TestDialog
import com.intellij.openapi.ui.TestDialogManager
import com.intellij.testFramework.fixtures.BasePlatformTestCase
import java.nio.file.Files
import java.nio.file.Path
import java.nio.file.LinkOption
import java.io.IOException
import java.awt.datatransfer.DataFlavor
import java.awt.datatransfer.StringSelection
import javax.xml.parsers.DocumentBuilderFactory
import kotlin.random.Random
import app.clotr.jetbrains.secretfiles.SecretFiles
import app.clotr.jetbrains.ignorefiles.ClotrIgnore
import app.clotr.jetbrains.ignorefiles.ClotrIgnoreConfig
import app.clotr.jetbrains.engine.EngineBridge
import app.clotr.jetbrains.engine.Finding
import app.clotr.jetbrains.engine.Scan
import app.clotr.jetbrains.settings.ClotrLocalState
import app.clotr.jetbrains.settings.ClotrPreferences
import app.clotr.jetbrains.settings.ClotrSettingsConfigurable
import app.clotr.jetbrains.clipboard.showCheck
import app.clotr.jetbrains.clipboard.showCheckResult
import app.clotr.jetbrains.clipboard.ClipboardChecker
import app.clotr.jetbrains.ClotrBundle
import app.clotr.jetbrains.ClotrProjectService
import app.clotr.jetbrains.withProgress

class ClotrInspectionTest : BasePlatformTestCase() {
    override fun setUp() {
        super.setUp()
        ClotrLocalState.getInstance().project(project.locationHash).apply { ignored = emptyList(); disabledFiles = emptyList() }
        Path.of(project.basePath!!).resolve(".clotrignore").let(Files::deleteIfExists)
        myFixture.enableInspections(ClotrInspection())
    }

    fun testOpenFileInspectionIsAvailableForEveryLanguage() {
        val pluginXml = requireNotNull(javaClass.getResourceAsStream("/META-INF/plugin.xml"))
        val descriptor = pluginXml.use { DocumentBuilderFactory.newInstance().newDocumentBuilder().parse(it) }
        val registrations = descriptor.getElementsByTagName("localInspection")
        val registration = (0 until registrations.length)
            .map { registrations.item(it) as org.w3c.dom.Element }
            .single { it.getAttribute("shortName") == "ClotrPrivateDetails" }
        assertEquals("", registration.getAttribute("language"))

        for (fileName in listOf("Sample.txt", "deploy.yaml", "settings.properties", "Deploy.kt", "config.json", "README.md")) {
            myFixture.configureByText(fileName, "key=AKIA4HPQ7XZ2R6TWLJ3N")
            val findings = myFixture.doHighlighting().filter { it.description?.contains("AWS Access Key") == true }
            assertTrue("$fileName should highlight the Clotr finding", findings.isNotEmpty())
            assertTrue("$fileName should use error highlighting", findings.all { it.severity == HighlightSeverity.ERROR })
        }

        myFixture.configureByText(".env", "AWS_ACCESS_KEY_ID=AKIA4HPQ7XZ2R6TWLJ3N")
        assertTrue(myFixture.doHighlighting().none { it.description?.contains("Clotr") == true })

        myFixture.configureByText("plain.txt", "This file has no private details.")
        assertTrue(myFixture.doHighlighting().none { it.description?.contains("Clotr") == true })
    }

    fun testOpenFileFindingShowsOnlyKindAndSharedWarningCopy() {
        myFixture.configureByText("Sample.kt", "val key = \"AKIA3HPQ7XZ2R6TWLJ3N\"")
        val problem = myFixture.doHighlighting().single { it.description?.contains("AWS Access Key") == true }
        assertTrue(problem.description!!.contains("AWS Access Key"))
        assertTrue(problem.description!!.contains("Sensitive information found. Check before sharing."))
        assertFalse(problem.description!!.contains("AKIA"))
    }

    fun testFindingSeverityMapsToJetBrainsHighlightLevels() {
        assertEquals(ProblemHighlightType.ERROR, ClotrInspection.highlightType("high"))
        assertEquals(ProblemHighlightType.WARNING, ClotrInspection.highlightType("medium"))
        assertEquals(ProblemHighlightType.WEAK_WARNING, ClotrInspection.highlightType("low"))
    }

    fun testQuickFixesSaveOnlyFingerprintOrFilePath() {
        myFixture.configureByText("Sample.kt", "val key = \"AKIA4HPQ7XZ2R6TWLJ3N\"")
        val fixes = myFixture.getAllQuickFixes()
        assertTrue(fixes.any { it.text == "Ignore this one" })
        assertTrue(fixes.any { it.text == "Turn off for this file" })
        myFixture.launchAction(fixes.first { it.text == "Ignore this one" })
        assertEquals(0, myFixture.doHighlighting().count { it.description?.contains("AWS Access Key") == true })
    }

    // Unticking a setting has to clear the open editor's warnings without the tab being reopened.
    fun testSavingChangedSettingsRechecksOpenFiles() {
        myFixture.configureByText("Sample.kt", "val key = \"AKIA4HPQ7XZ2R6TWLJ3N\"")
        myFixture.doHighlighting()
        val daemon = DaemonCodeAnalyzer.getInstance(project) as DaemonCodeAnalyzerImpl
        assertTrue("highlighting should be finished before the change", daemon.isAllAnalysisFinished(myFixture.file))

        val prefs = ClotrPreferences.getInstance()
        val settings = ClotrSettingsConfigurable()
        try {
            settings.createComponent()
            settings.apply()
            assertTrue("saving unchanged settings shouldn't recheck", daemon.isAllAnalysisFinished(myFixture.file))

            settings.personalDetails.isSelected = !prefs.personalDetailsInFiles
            settings.apply()
            assertFalse("saving a changed setting should recheck open files", daemon.isAllAnalysisFinished(myFixture.file))
        } finally {
            prefs.personalDetailsInFiles = false
            settings.disposeUIResources()
        }
    }

    fun testSecretEnvFileStaysSilentEvenWithAKey() {
        myFixture.configureByText(".env", "AWS_ACCESS_KEY_ID=AKIA4HPQ7XZ2R6TWLJ3N")
        assertTrue(myFixture.doHighlighting().none { it.description?.contains("Clotr") == true })
    }

    fun testSharedSecretFileRulesCoverOtherCredentialFilesAndLeaveExamplesAlone() {
        for (file in listOf(".env.production", ".envrc", "id_ed25519", "server.key", ".npmrc", ".aws/credentials", "secrets.yaml")) {
            assertTrue(file, SecretFiles.isSecretFile(file))
        }
        for (file in listOf(".env.example", ".env.sample", ".env.template", ".env.dist", "README.md")) {
            assertFalse(file, SecretFiles.isSecretFile(file))
        }
        assertTrue(SecretFiles.isSecretFile("account.json", "{\"type\":\"service_account\"}"))
    }

    // The code files and env templates here are only named like secrets. They count as secret files all the same, since
    // a type like `password: SecretString` or a stand-in like `API_KEY=paste_here` in one would get a false warning.
    fun testFilesNamedLikeSecretsStayQuiet() {
        val secretFiles = listOf(
            "secrets.json", "secrets.yaml", "secrets.yml", "secrets.toml", "secrets.env", "secrets.py", "secrets.tf",
            "app.secrets.json", "secrets.ts.json", "secrets.ts.bak", ".secrets", ".secrets.ts",
            ".env.local", ".env.ts", ".env.secrets.ts", ".env.example.local", ".env.local.example.bak",
            "secrets.ts", "secrets.go", "secrets.md", "app.secrets.ts", "secrets.test.ts",
            ".env.local.example", ".env.production.sample", ".env.test.template", ".env.local.dist",
        )
        for (file in secretFiles) {
            assertTrue(file, SecretFiles.isSecretFile(file))
            assertTrue(file, SecretFiles.isSecretFile("C:\\work\\app\\src\\$file"))
        }
        for (file in secretFiles) {
            myFixture.configureByText(file, "key=AKIA4HPQ7XZ2R6TWLJ3N")
            assertTrue(file, myFixture.doHighlighting().none { it.description?.contains("Clotr") == true })
        }
        for ((file, text) in listOf(
            "secrets.ts" to "type Login = { token: Buffer; password: Uint8Array; pin: string }\n",
            ".env.local.example" to "API_KEY=paste_here\nJWT_SECRET=fill_in_here\nDB_PASSWORD=not_set\t# yours\n",
        )) {
            myFixture.configureByText(file, text)
            assertTrue(file, myFixture.doHighlighting().none { it.description?.contains("Clotr") == true })
        }
    }

    fun testGitIgnoredSecretFileStaysQuietWithoutANote() {
        val root = Path.of(project.basePath!!)
        Files.createDirectories(root)
        Files.writeString(root.resolve(".gitignore"), "secrets.json\n")
        val service = project.getService(ClotrProjectService::class.java)
        assertTrue(service.isIgnoredByGit("secrets.json", root))
        assertFalse(service.shouldShowSecretNote(false, service.isIgnoredByGit("secrets.json", root)))
        myFixture.configureByText("secrets.json", "{\"key\": \"AKIA4HPQ7XZ2R6TWLJ3N\"}")
        assertTrue(myFixture.doHighlighting().none { it.description?.contains("Clotr") == true })
        Files.writeString(root.resolve(".gitignore"), "")
    }

    // Clotr doesn't read a file named like secrets, so the offer is all there is.
    fun testAFileOnlyNamedLikeSecretsIsOfferedForGitignore() {
        val root = Path.of(project.basePath!!)
        Files.createDirectories(root)
        val notes = mutableListOf<String>()
        project.messageBus.connect(testRootDisposable).subscribe(
            Notifications.TOPIC,
            object : Notifications {
                override fun notify(notification: Notification) {
                    notes += notification.content
                }
            },
        )
        val local = ApplicationManager.getApplication().getService(ClotrLocalState::class.java).project(project.locationHash)
        val shownBefore = local.secretNoteShown
        try {
            for ((file, isOffered) in listOf("secrets.ts" to true, ".env.local.example" to true, "main.ts" to false)) {
                local.secretNoteShown = false
                notes.clear()
                Files.writeString(root.resolve(file), "export const jwtSigningKey = \"q7Rm2VxKs9JpWfTn3YhB\";\n")
                val virtual = LocalFileSystem.getInstance().refreshAndFindFileByNioFile(root.resolve(file))!!
                myFixture.configureFromExistingVirtualFile(virtual)
                // The file is outside the test project's sources, where the IDE wouldn't start the check itself.
                val holder = ProblemsHolder(InspectionManager.getInstance(project), myFixture.file, true)
                ClotrInspection().buildVisitor(holder, true).visitFile(myFixture.file)
                PlatformTestUtil.dispatchAllInvocationEventsInIdeEventQueue()
                assertEquals(file, isOffered, ClotrBundle.message("secret.note") in notes)
            }
        } finally {
            local.secretNoteShown = shownBefore
            for (file in listOf("secrets.ts", ".env.local.example", "main.ts")) Files.deleteIfExists(root.resolve(file))
        }
    }

    fun testServiceAccountMarkerOnlyMakesWholeJsonKeyFileSecret() {
        val pretty = """{
            "type": "service_account",
            "project_id": "made-up-project",
            "private_key": "made-up-private-key"
        }"""
        val oneLine = """{"type":"service_account","project_id":"made-up-project","private_key":"made-up-private-key"}"""
        for (content in listOf(pretty, oneLine, "\uFEFF$pretty", "\uFEFF$oneLine")) {
            assertTrue(SecretFiles.isSecretFile("account.json", content))
            myFixture.configureByText("account.json", content)
            assertTrue(
                "a whole service-account key file should stay quiet",
                myFixture.doHighlighting().none { it.description?.contains("Clotr") == true },
            )
        }
    }

    fun testServiceAccountMarkerInOtherFilesKeepsFindings() {
        val cases = listOf(
            "README.md" to """Example JSON:
                ```json
                {"type": "service_account"}
                ```
                AWS_ACCESS_KEY_ID=AKIA4HPQ7XZ2R6TWLJ3N
            """.trimIndent(),
            "sample.py" to """example = '{"type":"service_account"}'
                AWS_ACCESS_KEY_ID = "AKIA4HPQ7XZ2R6TWLJ3N"
            """.trimIndent(),
            "accounts.json" to """[
                {"type":"service_account","project_id":"made-up-one","example_key":"AKIA4HPQ7XZ2R6TWLJ3N"},
                {"type":"service_account","project_id":"made-up-two"}
            ]""",
            "nested.json" to """{
                "type":"example",
                "sample":{"type":"service_account"},
                "example_key":"AKIA4HPQ7XZ2R6TWLJ3N"
            }""",
            "broken.json" to """{"type":"service_account","example_key":"AKIA4HPQ7XZ2R6TWLJ3N""",
        )

        val missed = mutableListOf<String>()
        for ((file, content) in cases) {
            myFixture.configureByText(file, content)
            val findings = myFixture.doHighlighting().filter { it.description?.contains("AWS Access Key") == true }
            if (findings.isEmpty()) missed += file
        }
        assertTrue("these files should keep their AWS finding: ${missed.joinToString()}", missed.isEmpty())
    }

    fun testCredentialStoresMatchWhereTheyLiveAndProjectFilesWithTheSameNameDoNot() {
        for (file in listOf(
            "/home/fixture/.kube/config",
            "C:\\Users\\fixture\\.docker\\config.json",
            "C:\\Users\\fixture\\AppData\\Roaming\\GitHub CLI\\hosts.yml",
            "/home/fixture/.config/gcloud/application_default_credentials.json",
            "/home/fixture/.gradle/gradle.properties",
            "/home/fixture/.bash_history",
            "C:\\Users\\fixture\\AppData\\Roaming\\Microsoft\\Windows\\PowerShell\\PSReadLine\\ConsoleHost_history.txt",
            "infra/terraform.tfstate.backup",
            "android/app/release.keystore",
            "server/truststore.jks",
        )) {
            assertTrue(file, SecretFiles.isSecretFile(file))
        }
        for (file in listOf("config", "src/config", "docker/config.json", "android/gradle.properties", "settings.xml")) {
            assertFalse(file, SecretFiles.isSecretFile(file))
        }
    }

    fun testProjectGitignoreControlsSecretFileNoteEligibility() {
        val root = Path.of(project.basePath!!)
        Files.createDirectories(root)
        val ignoreFile = root.resolve(".gitignore")
        Files.writeString(ignoreFile, ".env\n")
        val service = project.getService(ClotrProjectService::class.java)
        assertTrue(service.isIgnoredByGit(".env", root))
        assertFalse(service.shouldShowSecretNote(false, true))
        assertFalse(service.shouldShowSecretNote(true, false))
        assertTrue(service.shouldShowSecretNote(false, false))
        Files.writeString(ignoreFile, "")
        assertFalse(service.isIgnoredByGit(".env", root, null))
    }

    // A wrong "ignored" hides the only note before a secret file is committed, so these follow Git's own rules.
    fun testGitignoreRulesAreReadAsGitReadsThem() {
        val repo = Files.createTempDirectory("clotr-gitignore-git")
        val service = project.getService(ClotrProjectService::class.java)
        try {
            Files.createDirectories(repo.resolve(".git/info"))
            // A leading slash keeps a rule to the folder of its .gitignore.
            Files.writeString(repo.resolve(".gitignore"), "/.env\n")
            assertTrue(service.isIgnoredByGit(".env", repo, null))
            assertFalse(service.isIgnoredByGit("backend/.env", repo, null))
            Files.writeString(repo.resolve(".gitignore"), "config/.env\n")
            assertTrue(service.isIgnoredByGit("config/.env", repo, null))
            assertFalse(service.isIgnoredByGit("app/config/.env", repo, null))

            // The project can be a folder inside the repository, whose top .gitignore still counts.
            val sub = Files.createDirectories(repo.resolve("sub"))
            Files.writeString(repo.resolve(".gitignore"), ".env\n")
            assertTrue(service.isIgnoredByGit(".env", sub, null))

            // The repository's own exclude file and the person's global one count too.
            Files.writeString(repo.resolve(".gitignore"), "")
            Files.writeString(repo.resolve(".git/info/exclude"), ".env\n")
            assertTrue(service.isIgnoredByGit(".env", sub, null))
            Files.writeString(repo.resolve(".git/info/exclude"), "")
            assertFalse(service.isIgnoredByGit(".env", sub, null))
            val global = Files.writeString(Files.createTempFile("clotr-global-ignore", ""), "*.env\n")
            try {
                assertTrue(service.isIgnoredByGit(".env", sub, global))
                Files.writeString(repo.resolve(".gitignore"), "!.env\n")
                assertFalse("a .gitignore rule outranks the global file", service.isIgnoredByGit(".env", sub, global))
            } finally {
                Files.deleteIfExists(global)
            }
        } finally {
            repo.toFile().deleteRecursively()
        }
    }

    // A rule that ends in a slash names folders only. It hid the note for a .env file that Git would still commit.
    fun testAFoldersOnlyGitignoreRuleDoesNotCoverAFileOfThatName() {
        val repo = Files.createTempDirectory("clotr-gitignore-folders")
        val service = project.getService(ClotrProjectService::class.java)
        try {
            Files.createDirectories(repo.resolve(".git"))
            for (rule in listOf(".env/", "/.env/", "**/.env/", "*.env/")) {
                Files.writeString(repo.resolve(".gitignore"), "$rule\n")
                assertFalse(rule, service.isIgnoredByGit(".env", repo, null))
                assertFalse(rule, service.isIgnoredByGit("app/.env", repo, null))
            }
            // A folder rule still covers the files inside that folder, at any depth unless it's anchored.
            Files.writeString(repo.resolve(".gitignore"), "config/\n")
            assertTrue(service.isIgnoredByGit("config/.env", repo, null))
            assertTrue(service.isIgnoredByGit("app/config/.env", repo, null))
            assertFalse(service.isIgnoredByGit("config", repo, null))
            Files.writeString(repo.resolve(".gitignore"), "/config/\n")
            assertTrue(service.isIgnoredByGit("config/.env", repo, null))
            assertFalse(service.isIgnoredByGit("app/config/.env", repo, null))
            // A folders-only "!" rule can't bring a file back either.
            Files.writeString(repo.resolve(".gitignore"), ".env\n!.env/\n")
            assertTrue(service.isIgnoredByGit(".env", repo, null))
        } finally {
            repo.toFile().deleteRecursively()
        }
    }

    fun testTheGlobalGitIgnoreFileIsFoundWhereGitLooks() {
        val home = Files.createTempDirectory("clotr-git-home")
        val service = project.getService(ClotrProjectService::class.java)
        try {
            assertEquals(home.resolve(".config/git/ignore"), service.globalGitExcludesFile(home, null))
            val xdg = Files.createDirectories(home.resolve("xdg"))
            assertEquals(xdg.resolve("git/ignore"), service.globalGitExcludesFile(home, xdg.toString()))
            Files.writeString(home.resolve(".gitconfig"), "[user]\n\tname = Example\n[core]\n\texcludesFile = ~/my-ignore\n")
            assertEquals(home.resolve("my-ignore"), service.globalGitExcludesFile(home, null))
        } finally {
            home.toFile().deleteRecursively()
        }
    }

    // In a Git worktree, .git is a file naming the real folder, which shares its exclude file with the main checkout.
    fun testAWorktreeReadsTheSharedExcludeFile() {
        val main = Files.createTempDirectory("clotr-git-main")
        val tree = Files.createTempDirectory("clotr-git-tree")
        val service = project.getService(ClotrProjectService::class.java)
        try {
            val worktreeDir = Files.createDirectories(main.resolve(".git/worktrees/tree"))
            Files.createDirectories(main.resolve(".git/info"))
            Files.writeString(main.resolve(".git/info/exclude"), ".env\n")
            Files.writeString(worktreeDir.resolve("commondir"), "../..\n")
            Files.writeString(tree.resolve(".git"), "gitdir: $worktreeDir\n")
            assertTrue(service.isIgnoredByGit(".env", tree, null))
        } finally {
            main.toFile().deleteRecursively()
            tree.toFile().deleteRecursively()
        }
    }

    fun testProjectGitignoreRulesHaveTheSameInputLimitsAsClotrIgnore() {
        val root = Files.createTempDirectory("clotr-gitignore-limits")
        val ignoreFile = root.resolve(".gitignore")
        val service = project.getService(ClotrProjectService::class.java)
        try {
            val oversizedPattern = "*".repeat(1025) + "\n"
            Files.writeString(ignoreFile, oversizedPattern)
            assertFalse(service.isIgnoredByGit(".env", root, null))

            Files.writeString(ignoreFile, ".env\n" + "#".repeat(65 * 1024))
            assertFalse(service.isIgnoredByGit(".env", root, null))

            Files.writeString(ignoreFile, "# padding\n".repeat(8192) + ".env\n")
            assertFalse(service.isIgnoredByGit(".env", root, null))
        } finally {
            Files.deleteIfExists(ignoreFile)
            Files.deleteIfExists(root)
        }
    }

    fun testProjectGitignoreStarRulesStayResponsive() {
        val root = Files.createTempDirectory("clotr-gitignore-glob")
        val ignoreFile = root.resolve(".gitignore")
        val pattern = "*a".repeat(40) + "b"
        Files.writeString(ignoreFile, "$pattern\n")
        try {
            val started = System.nanoTime()
            assertFalse(project.getService(ClotrProjectService::class.java)
                .isIgnoredByGit("a".repeat(120) + "c", root, null))
            val elapsed = (System.nanoTime() - started) / 1_000_000
            assertTrue("A bounded Git ignore match took $elapsed ms", elapsed < 500)
        } finally {
            Files.deleteIfExists(ignoreFile)
            Files.deleteIfExists(root)
        }
    }

    fun testAddToGitignoreRefusesASymbolicLink() {
        val root = Files.createTempDirectory("clotr-gitignore-link")
        val ignoreFile = root.resolve(".gitignore")
        val target = root.resolve("target.txt")
        Files.writeString(target, "leave this file alone\n")
        try {
            try {
                Files.createSymbolicLink(ignoreFile, target.fileName)
            } catch (_: IOException) {
                return // Some Windows installations do not allow creating links for an unprivileged test process.
            } catch (_: UnsupportedOperationException) {
                return
            }

            assertFalse(project.getService(ClotrProjectService::class.java)
                .addSecretFilesToGitignore(root, listOf(".env")))
            assertEquals("leave this file alone\n", Files.readString(target))
            assertTrue(Files.isSymbolicLink(ignoreFile))
        } finally {
            Files.deleteIfExists(ignoreFile)
            Files.deleteIfExists(target)
            Files.deleteIfExists(root)
        }
    }

    fun testAddToGitignoreRefusesNonRegularFiles() {
        val root = Files.createTempDirectory("clotr-gitignore-directory")
        val ignoreFile = Files.createDirectory(root.resolve(".gitignore"))
        try {
            assertFalse(project.getService(ClotrProjectService::class.java)
                .addSecretFilesToGitignore(root, listOf(".env")))
            assertTrue(Files.isDirectory(ignoreFile, LinkOption.NOFOLLOW_LINKS))
            assertEquals(emptyList<String>(), Files.list(ignoreFile).use { it.toList() }.map { it.fileName.toString() })
        } finally {
            Files.deleteIfExists(ignoreFile)
            Files.deleteIfExists(root)
        }
    }

    fun testAddToGitignoreRefusesPathsThatWouldCreateExtraLines() {
        val root = Files.createTempDirectory("clotr-gitignore-newline")
        val ignoreFile = root.resolve(".gitignore")
        try {
            assertFalse(project.getService(ClotrProjectService::class.java)
                .addSecretFilesToGitignore(root, listOf("nested/first\n!*.env")))
            assertFalse(Files.exists(ignoreFile))
        } finally {
            Files.deleteIfExists(ignoreFile)
            Files.deleteIfExists(root)
        }
    }

    fun testAddToGitignoreEscapesOnePathAsOneLiteralRule() {
        val root = Files.createTempDirectory("clotr-gitignore-escape")
        val ignoreFile = root.resolve(".gitignore")
        try {
            assertTrue(project.getService(ClotrProjectService::class.java)
                .addSecretFilesToGitignore(root, listOf("nested/#literal[1]*?.env ")))
            assertEquals("nested/#literal\\[1\\]\\*\\?.env\\ \n", Files.readString(ignoreFile))
            assertTrue(ClotrIgnore.gitIgnoreMatches(
                "nested/#literal\\[1\\]\\*\\?.env\\ ",
                "nested/#literal[1]*?.env ",
            ))
        } finally {
            Files.deleteIfExists(ignoreFile)
            Files.deleteIfExists(root)
        }
    }

    fun testEnvironmentReferencesAndPlaceholdersStaySilent() {
        myFixture.configureByText(
            "Sample.kt",
            """System.getenv("X")
                |process.env.X
                |os.environ["X"]
                |${'$'}{X}
                |<your-key>""".trimMargin(),
        )
        assertTrue(myFixture.doHighlighting().none { it.description?.contains("Clotr") == true })
    }

    fun testHardcodedCredentialProducesOneFindingWithoutShowingValue() {
        myFixture.configureByText("Sample.kt", "val key = \"AKIA5HPQ7XZ2R6TWLJ3N\"")
        val problems = myFixture.doHighlighting().filter { it.description?.contains("AWS Access Key") == true }
        assertEquals(1, problems.size)
        assertTrue(problems.single().description!!.contains("Sensitive information found. Check before sharing."))
        assertTrue(problems.single().description!!.contains("AWS Access Key"))
        assertFalse(problems.single().description!!.contains("AKIA"))
    }

    fun testPersonalDetailsStayOffInOrdinaryFiles() {
        myFixture.configureByText("Contact.txt", "My address is 123 Main Street, Springfield, IL 62704")
        assertTrue(myFixture.doHighlighting().none { it.description?.contains("Clotr") == true })
    }

    // Inspect Code and the check before a commit visit files nobody opened, and only closing a file clears its count.
    fun testFilesThatAreNotOpenNeverCountInTheStatusBar() {
        val service = project.getService(ClotrProjectService::class.java)
        val (findings, unchecked) = service.findingCount() to service.uncheckedCount()
        val closed = myFixture.addFileToProject("closed/Leak.txt", "key=AKIA4HPQ7XZ2R6TWLJ3N")
        val tooLarge = myFixture.addFileToProject("closed/Large.txt", "x".repeat(1024 * 1024 + 1))
        for (onTheFly in listOf(false, true)) for (file in listOf(closed, tooLarge)) {
            val holder = ProblemsHolder(InspectionManager.getInstance(project), file, onTheFly)
            ClotrInspection().buildVisitor(holder, onTheFly).visitFile(file)
            if (file == closed) assertEquals(1, holder.resultCount)
        }
        assertEquals(findings, service.findingCount())
        assertEquals(unchecked, service.uncheckedCount())
    }

    fun testStatusCountsCanBeReadWhileInspectionsUpdateThem() {
        val service = project.getService(ClotrProjectService::class.java)
        val (findings, unchecked) = service.findingCount() to service.uncheckedCount()
        val failure = AtomicReference<Throwable>()
        val writers = (0 until 4).map { writer ->
            thread {
                try {
                    for (i in 0 until 5000) {
                        if (i % 2 == 0) service.updateCount("/clotr-race/$writer/$i", 1) else service.markUnchecked("/clotr-race/$writer/$i")
                    }
                } catch (error: Throwable) {
                    failure.compareAndSet(null, error)
                }
            }
        }
        try {
            while (writers.any { it.isAlive } && failure.get() == null) {
                service.findingCount()
                service.uncheckedCount()
            }
        } catch (error: Throwable) {
            failure.compareAndSet(null, error)
        }
        writers.forEach { it.join() }
        PlatformTestUtil.dispatchAllInvocationEventsInIdeEventQueue()
        assertNull(failure.get())
        assertEquals(findings + 10000, service.findingCount())
        assertEquals(unchecked + 10000, service.uncheckedCount())
        for (writer in 0 until 4) for (i in 0 until 5000) service.updateCount("/clotr-race/$writer/$i", 0)
        PlatformTestUtil.dispatchAllInvocationEventsInIdeEventQueue()
    }

    fun testEveryCopyOfARepeatedCredentialIsHighlighted() {
        val key = "AKIA4HPQ7XZ2R6TWLJ3N"
        val text = "first = $key\nsecond = $key\n"
        myFixture.configureByText("Twice.txt", text)
        val problems = myFixture.doHighlighting().filter { it.description?.contains("AWS Access Key") == true }
        assertEquals(listOf(text.indexOf(key), text.lastIndexOf(key)), problems.map { it.startOffset }.sorted())
        assertEquals(2, project.getService(ClotrProjectService::class.java).findingCount())
    }

    // A found value can also sit inside a longer name or number. Only the copies that stand on their own get a
    // warning, and each of those gets one. The values are made up for each run, and each text puts a copy inside a
    // longer one first, where the first match in the text lands.
    fun testAPasswordInsideALongerNameGetsNoWarningOfItsOwn() {
        val letters = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ"
        val password = (1..6).map { letters.random() }.joinToString("") + Random.nextInt(100000, 1000000)
        val once = "backup = ${password}Old\npassword = \"$password\"\nname = my$password\n"
        assertEquals(copies(once, "\"$password\"", password), warned(once, "Password or Secret"))
        val twice = once + "confirm = \"$password\"\n"
        assertEquals(copies(twice, "\"$password\"", password), warned(twice, "Password or Secret"))
    }

    fun testAPinInsideALongerNumberGetsNoWarningOfItsOwn() {
        val pin = ('1'..'9').shuffled().take(4).joinToString("")
        val once = "order 1${pin}3\npin: $pin\nref ${pin}9\n"
        assertEquals(copies(once, ": $pin\n", pin), warned(once, "Password or Secret"))
        val twice = once + "again: $pin\n"
        assertEquals(copies(twice, ": $pin\n", pin), warned(twice, "Password or Secret"))
    }

    // The longer internal IP is a value of its own, so it keeps its own warning.
    fun testAnInternalIpInsideALongerOneGetsNoWarningOfItsOwn() {
        val ip = "10.${Random.nextInt(1, 255)}.${Random.nextInt(1, 255)}.${Random.nextInt(10, 26)}"
        val once = "cache ${ip}0\ndb $ip\nedge 1$ip\n"
        assertEquals(copies(once, "${ip}0", "${ip}0") + copies(once, " $ip\n", ip), warned(once, "Internal IP Address"))
        val twice = once + "replica $ip\n"
        assertEquals(copies(twice, "${ip}0", "${ip}0") + copies(twice, " $ip\n", ip), warned(twice, "Internal IP Address"))
    }

    // The engine finds a bot token right after /bot in a URL, so a value with no copy standing alone keeps a warning on
    // every copy.
    fun testAValueTheEngineFoundJoinedToAWordKeepsItsWarnings() {
        val chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789"
        val token = "${Random.nextInt(100000000, 1000000000)}:AA" + (1..33).map { chars.random() }.joinToString("")
        val text = "curl https://api.telegram.org/bot$token/getMe\ncurl https://api.telegram.org/bot$token/getUpdates\n"
        val kind = project.getService(ClotrProjectService::class.java).engine.check(text).single().name
        assertEquals(copies(text, "/bot$token/", token), warned(text, kind))
    }

    fun testEveryCopyOfACardCodeKeepsItsWarning() {
        for (label in listOf("password", "PIN", "2FA", "MFA", "PW", "token")) {
            val text = "cvv: 4821\n$label: 4821\n"
            assertEquals(label, copies(text, ": 4821", "4821"), cardCodes(text))
        }
        val twoLines = "cvv: 123\nsecurity\ncode:\n123\n"
        assertEquals(copies(twoLines, ": 123", "123") + copies(twoLines, "\n123\n", "123"), cardCodes(twoLines))
    }

    fun testOtherRepeatedValuesKeepEveryWarning() {
        val card = "4111 1111 1111 1111"
        val cards = "card $card\nagain $card\n"
        assertEquals(copies(cards, card, card), warned(cards, "Credit Card Number"))
        val key = "AKIA4HPQ7XZ2R6TWLJ3N"
        val keys = "first = $key\nsecond = $key\n"
        assertEquals(copies(keys, key, key), warned(keys, "AWS Access Key"))
        val password = "hunter2Blue9"
        val passwords = "password = \"$password\"\nprint(\"\\n$password\")\nurl = \"?q=%3D$password\"\n"
        assertEquals(copies(passwords, "= \"$password", password), warned(passwords, "Password or Secret"))
    }

    private fun cardCodes(text: String) = warned(text, "Card Security Code")

    /** Where `value` sits in each copy of `around` in the text. */
    private fun copies(text: String, around: String, value: String): List<Pair<Int, Int>> {
        val found = mutableListOf<Pair<Int, Int>>()
        var at = text.indexOf(around)
        while (at >= 0) {
            val start = at + around.indexOf(value)
            found += start to start + value.length
            at = text.indexOf(around, at + 1)
        }
        return found
    }

    /** Where the warnings for `kind` sit once the text is open, in order. */
    private fun warned(text: String, kind: String): List<Pair<Int, Int>> {
        myFixture.configureByText("Sample.txt", text)
        return myFixture.doHighlighting().filter { it.description?.contains(kind) == true }
            .map { it.startOffset to it.endOffset }.sortedWith(compareBy({ it.first }, { it.second }))
    }

    // Card, card security code, gift card and bank numbers sit in the engine's personal group, but they're money, so
    // they warn with personal details off, as they did before. The rest of the group waits for the setting. The
    // values are made up for each run.
    fun testMoneyWarnsByDefaultAndOtherPersonalDetailsWaitForTheSetting() {
        val prefs = ClotrPreferences.getInstance()
        assertFalse(prefs.personalDetailsInFiles)
        val money = listOf(
            "card ${madeUpCardNumber()}",
            "the CVV is ${Random.nextInt(100, 1000)}",
            "the gift card code is ${(1..3).joinToString("-") { giftCardBlock() }}",
            "sort code ${digits(2)}-${digits(2)}-${digits(2)} account ${digits(8)}",
        ).joinToString("\n", postfix = "\n")
        assertEquals(listOf("Bank Account or Routing Number", "Card Security Code", "Credit Card Number", "Gift Card Code"), warnedKinds(money))

        val personal = listOf(
            "MRN: ${Random.nextInt(1000000, 10000000)}",
            "my medicare card number is ${madeUpMedicareNumber()}",
            "my home IP is ${Random.nextInt(100, 127)}.${Random.nextInt(100, 255)}.${Random.nextInt(100, 255)}.${Random.nextInt(100, 255)}",
            "insurance member ID: ${letters(3)}${digits(9)}",
            "driver's license number: ${letters(1)}${Random.nextInt(1000000, 10000000)}",
            "my gamertag is ${letters(1)}${"aeiou".random()}${letters(1).lowercase()}${"aeiou".random()}${Random.nextInt(10, 100)}",
            "mail me at ${letters(8).lowercase()}@example.com",
            "My address is ${Random.nextInt(100, 10000)} Main Street, Springfield, IL 62704",
        ).joinToString("\n", postfix = "\n")
        assertEquals(emptyList<String>(), warnedKinds(personal))
        prefs.personalDetailsInFiles = true
        prefs.minimumSeverity = "low"
        try {
            val expected = listOf(
                "Driver's License Number", "Email Address", "Gamer Tag", "Insurance Member ID", "Medical Record Number",
                "Medicare Number", "Street Address", "Your IP Address",
            )
            assertEquals(expected, warnedKinds(personal))
        } finally {
            prefs.personalDetailsInFiles = false
            prefs.minimumSeverity = "medium"
        }
    }

    // The same split over every kind the engine groups as personal, including ones no made-up text reaches (a name
    // you saved, a photo's location).
    fun testOnlyTheFourMoneyKindsOfThePersonalGroupWarnWithPersonalDetailsOff() {
        val engine = project.getService(ClotrProjectService::class.java).engine
        val personal = engine.evalForTest("JSON.stringify(Clotr.PATTERNS.filter((p) => p.group === 'personal').map((p) => p.id))")
            .removeSurrounding("[", "]").split(",").map { it.removeSurrounding("\"") }
        assertEquals(26, personal.size)
        val warned = personal.filterNot { ClotrInspection.waitsForPersonalDetails(Finding("", it, it, "high", "", "", "personal")) }
        assertEquals(listOf("bank_account", "card_code", "credit_card", "gift_card"), warned.sorted())
        assertFalse(ClotrInspection.waitsForPersonalDetails(Finding("", "aws_access_key", "", "high", "", "", "credentials")))
    }

    private fun digits(count: Int) = (1..count).joinToString("") { Random.nextInt(10).toString() }

    private fun letters(count: Int) = (1..count).joinToString("") { "ABCDEFGHJKMNPQRSTUVWXYZ".random().toString() }

    private fun giftCardBlock() = "${letters(1)}${Random.nextInt(2, 10)}${letters(1)}${Random.nextInt(2, 10)}"

    /** A card number that passes the Luhn check, as a real one does. */
    private fun madeUpCardNumber(): String {
        val start = listOf(4) + List(14) { Random.nextInt(10) }
        val sum = start.reversed().mapIndexed { i, digit -> if (i % 2 == 0) (digit * 2).let { if (it > 9) it - 9 else it } else digit }.sum()
        return (start + (10 - sum % 10) % 10).joinToString("").chunked(4).joinToString(" ")
    }

    /** An Australian Medicare number: its 9th digit checks the first 8. */
    private fun madeUpMedicareNumber(): String {
        val start = listOf(Random.nextInt(2, 7)) + List(7) { Random.nextInt(10) }
        val check = start.zip(listOf(1, 3, 7, 9, 1, 3, 7, 9)).sumOf { (digit, weight) -> digit * weight } % 10
        val number = (start + check + Random.nextInt(10)).joinToString("")
        return "${number.take(4)} ${number.substring(4, 9)} ${number.substring(9)}"
    }

    /** The kinds named in the warnings once the text is open, in order. */
    private fun warnedKinds(text: String): List<String> {
        myFixture.configureByText("Details.txt", text)
        return myFixture.doHighlighting().mapNotNull { it.description }.filter { it.contains("Sensitive information found") }
            .map { it.substringBefore("Sensitive information found").trim() }.sorted()
    }

    fun testOversizedFileIsMarkedUncheckedInsteadOfShowingAnAllClearStatus() {
        myFixture.configureByText("Sample.kt", "val key = \"AKIA4HPQ7XZ2R6TWLJ3N\"")
        myFixture.doHighlighting()
        val service = project.getService(ClotrProjectService::class.java)
        assertEquals(1, service.findingCount())

        myFixture.configureByText("Sample.kt", "x".repeat(1024 * 1024 + 1))
        val warnings = myFixture.doHighlighting()

        assertEquals(0, service.findingCount())
        assertEquals(1, service.uncheckedCount())
        assertTrue(warnings.any { it.description?.contains("over 1 MiB") == true })
    }

    /** Runs `work` while the engine's clock jumps a second at each look, so every scan stops at its time limit. */
    private fun <T> withScanTimeLimitReached(work: () -> T): T {
        val engine = project.getService(ClotrProjectService::class.java).engine
        engine.evalForTest("globalThis.clotrRealNow = Date.now; { let now = Date.now(); Date.now = () => (now += 1000); }")
        try {
            return work()
        } finally {
            engine.evalForTest("Date.now = globalThis.clotrRealNow")
        }
    }

    // A long file runs into the engine's time limit (it runs without a JIT in the IDE). What it didn't check could
    // hold a credential, so the file must not count as clean.
    fun testPartlyCheckedFileIsMarkedUncheckedInsteadOfShowingAnAllClearStatus() {
        val service = project.getService(ClotrProjectService::class.java)
        val text = "val line = \"partly checked\"\n".repeat(2000) + "val key = \"AKIA4HPQ7XZ2R6TWLJ3N\"\n"
        myFixture.configureByText("Partial.txt", text)

        val warnings = withScanTimeLimitReached { myFixture.doHighlighting() }

        assertEquals(1, service.uncheckedCount())
        assertTrue(warnings.any { it.description?.contains("did not check part of this file") == true })
    }

    fun testPartlyCheckedClipboardNeverSaysItFoundNothing() {
        val shown = mutableListOf<String>()
        val previous = TestDialogManager.setTestDialog(TestDialog { message: String -> shown += message; -1 })
        try {
            withScanTimeLimitReached {
                showCheck(project, "line = \"partly checked clipboard\"\n".repeat(2000) + "key=AKIA4HPQ7XZ2R6TWLJ3N\n")
            }
        } finally {
            TestDialogManager.setTestDialog(previous)
        }
        assertEquals(1, shown.size)
        assertFalse(shown.single() == ClotrBundle.message("found.none"))
        assertTrue(shown.single().contains("did not check part of this text"))
    }

    fun testClipboardCheckOffersMaskedBandagedText() {
        val engine = EngineBridge.start("00112233445566778899aabbccddeeff")
        try {
            val result = withProgress(project, "test") { ClipboardChecker.check(engine, "key=AKIA4HPQ7XZ2R6TWLJ3N") }
            assertEquals(1, result.findings.size)
            assertTrue(result.findings.single().preview.contains("AK…3N"))
            assertTrue(result.cleaned!!.contains("[REDACTED AWS ACCESS KEY]"))
            assertFalse(result.cleaned!!.contains("AKIA4HPQ7XZ2R6TWLJ3N"))
        } finally {
            engine.close()
        }
    }

    // A check that stopped partway hid only what it had found, so its "cleaned" copy kept every key past the cut.
    fun testHideItAfterAPartlyCheckedTextHidesTheKeysPastTheCut() {
        val text = keysPastTheCut()
        val clipboard = copyCleanedVersion(text, stopAt = 48 * 1024)
        assertTrue("Hide it copied nothing", clipboard != CLIPBOARD_BEFORE)
        for (key in KEYS) assertFalse("$key is still in the copy", clipboard.contains(key))
        assertEquals(KEYS.size, Regex("\\[REDACTED AWS ACCESS KEY]").findAll(clipboard).count())
        assertEquals(text.lines().size, clipboard.lines().size)
    }

    // A CRLF file opens with LF in its document, with a different key every 60 lines, most of them past the cut.
    fun testHideItAfterAPartlyCheckedCrlfFileHidesEveryKey() {
        val keys = (0 until 50).map { madeUpAwsKey(100 + it) }
        val disk = (0 until 3000).joinToString("") { i -> if (i % 60 == 7) "key$i = ${keys[i / 60]}\r\n" else "line $i of a long file\r\n" }
        val file = myFixture.tempDirFixture.createFile("Long.txt")
        WriteAction.runAndWait<IOException> { file.setBinaryContent(disk.toByteArray(Charsets.UTF_8)) }
        myFixture.configureFromExistingVirtualFile(file)
        val document = myFixture.editor.document.text
        assertEquals(disk.replace("\r\n", "\n"), document)
        val clipboard = copyCleanedVersion(document, stopAt = 40 * 1024)
        for (key in keys) assertFalse("$key is still in the copy", clipboard.contains(key))
        assertEquals(50, Regex("\\[REDACTED AWS ACCESS KEY]").findAll(clipboard).count())
    }

    // A check that can't finish (here every check stops early) hands nothing back as clean, and says what it skipped.
    fun testHideItThatCannotFinishCopiesNothingAndSaysWhichLines() {
        val text = keysPastTheCut()
        val shown = mutableListOf<String>()
        val clipboard = copyCleanedVersion(text, stopAt = 1024, shown = shown)
        assertEquals(CLIPBOARD_BEFORE, clipboard)
        val lines = text.trimEnd('\n').lines().size
        assertTrue(shown.last(), shown.last().contains(ClotrBundle.message("found.notCopied", 1, lines)))
    }

    fun testAPartlyCheckedClipboardHandsBackNoCleanedCopy() {
        val engine = project.getService(ClotrProjectService::class.java).engine
        val checked = engine.withChecksStoppedAt(48 * 1024) {
            withProgress(project, "test") { ClipboardChecker.check(engine, keysPastTheCut(), "medium", ClotrIgnoreConfig()) }
        }
        assertTrue(checked.truncated)
        assertTrue(checked.findings.isNotEmpty())
        assertNull(checked.cleaned)
    }

    // A made-up second key, put together here so the whole value is written nowhere.
    private val keyPastTheCut = "AKIA" + "QX7M2WRT" + "5NPLK3VY"

    /** A scan of `text` as if the engine stopped between the two keys: it reached the first and never the second. */
    private fun scanCutBeforeSecondKey(engine: EngineBridge, text: String): Scan {
        val cut = text.indexOf(keyPastTheCut)
        val full = engine.scan(text, "copied")
        val reached = full.ranges.filter { it.start < cut }
        val fingerprints = reached.map { it.fp }.toSet()
        return Scan(full.findings.filter { it.fp in fingerprints }, reached, truncated = true)
    }

    fun testCutShortClipboardCheckOffersNoCleanedText() {
        val engine = EngineBridge.start("00112233445566778899aabbccddeeff")
        val text = "first=AKIA4HPQ7XZ2R6TWLJ3N\n" + "filler line\n".repeat(50) + "second=$keyPastTheCut\n"
        try {
            val result = withProgress(project, "test") {
                ClipboardChecker.check(engine, text, scanCutBeforeSecondKey(engine, text), "medium", ClotrIgnoreConfig())
            }
            assertEquals(1, result.findings.size)
            assertTrue(result.truncated)
            assertNull(result.cleaned)
        } finally {
            engine.close()
        }
    }

    // The dialog lists only what the cut-short check found, and Hide it checks the rest before it copies anything.
    fun testCutShortCheckHideItChecksTheRestBeforeCopying() {
        val engine = EngineBridge.start("00112233445566778899aabbccddeeff")
        val text = "first=AKIA4HPQ7XZ2R6TWLJ3N\n" + "filler line\n".repeat(50) + "second=$keyPastTheCut\n"
        val shown = mutableListOf<String>()
        // Answers every dialog with its first button, Copy a cleaned version.
        val previous = TestDialogManager.setTestDialog(TestDialog { message: String -> shown += message; 0 })
        CopyPasteManager.getInstance().setContents(StringSelection(CLIPBOARD_BEFORE))
        try {
            val result = withProgress(project, "test") {
                ClipboardChecker.check(engine, text, scanCutBeforeSecondKey(engine, text), "medium", ClotrIgnoreConfig())
            }
            showCheckResult(project, text, result) { ClipboardChecker.hide(engine, text, result, "medium", ClotrIgnoreConfig()) }
        } finally {
            TestDialogManager.setTestDialog(previous)
            engine.close()
        }
        assertEquals(2, shown.size)
        assertTrue(shown.first().contains(ClotrBundle.message("found.part")))
        assertTrue(shown.first().contains("AK…3N"))
        assertEquals(1, Regex("AK…").findAll(shown.first()).count())
        assertEquals(ClotrBundle.message("found.copiedMore"), shown.last())
        val clipboard = CopyPasteManager.getInstance().getContents<String>(DataFlavor.stringFlavor)!!
        assertFalse(clipboard.contains("AKIA4HPQ7XZ2R6TWLJ3N"))
        assertFalse(clipboard.contains(keyPastTheCut))
        assertEquals(2, Regex("\\[REDACTED AWS ACCESS KEY]").findAll(clipboard).count())
    }

    /** Presses "Copy a cleaned version" on `text` with every check stopping after `stopAt` characters. */
    private fun copyCleanedVersion(text: String, stopAt: Int, shown: MutableList<String> = mutableListOf()): String {
        CopyPasteManager.getInstance().setContents(StringSelection(CLIPBOARD_BEFORE))
        val previous = TestDialogManager.setTestDialog(TestDialog { message: String -> shown += message; 0 })
        try {
            project.getService(ClotrProjectService::class.java).engine.withChecksStoppedAt(stopAt) { showCheck(project, text) }
        } finally {
            TestDialogManager.setTestDialog(previous)
        }
        assertTrue(shown.first(), shown.first().contains(ClotrBundle.message("found.part")))
        return CopyPasteManager.getInstance().getContents<String>(DataFlavor.stringFlavor)!!
    }

    private fun keysPastTheCut(): String =
        "key = ${KEYS[0]}\n" + "line = \"partly checked clipboard\"\n".repeat(3000) + KEYS.drop(1).joinToString("") { "key = $it\n" }

    private companion object {
        const val CLIPBOARD_BEFORE = "clipboard before"
        // Made-up keys in the AWS shape.
        val KEYS = listOf("AKIA4HPQ7XZ2R6TWLJ3N", "AKIA2MQ7XZ4HPR6TWLJ5", "AKIA7TWLJ3N4HPQ2XZ6R")
    }
}

/**
 * Runs `work` with each check of a text longer than `chars` stopping there, as one that runs out of time does: it
 * reports what it found before that point, and that it stopped early.
 */
internal fun <T> EngineBridge.withChecksStoppedAt(chars: Int, work: () -> T): T {
    evalForTest("""
        globalThis.clotrRealDetect = Clotr.detect;
        Clotr.detect = Object.assign((text) => {
          if (typeof text !== 'string' || text.length <= $chars) return clotrRealDetect(text);
          const results = clotrRealDetect(text.slice(0, $chars));
          results.truncated = true;
          return results;
        }, { forget: clotrRealDetect.forget });
    """.trimIndent())
    try {
        return work()
    } finally {
        evalForTest("Clotr.detect = globalThis.clotrRealDetect")
    }
}

/** A made-up AWS access key ID, the same for the same `seed`. */
internal fun madeUpAwsKey(seed: Int): String {
    val random = Random(seed)
    return "AKIA" + (1..16).map { "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"[random.nextInt(32)] }.joinToString("")
}
