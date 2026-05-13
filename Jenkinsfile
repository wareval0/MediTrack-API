// =====================================================================
// MediTrack API — Jenkins pipeline
//
// Credenciales requeridas (configurar en Jenkins → Manage Credentials):
//   - ghcr-creds          : Username/Password (GHCR PAT con write:packages)
//   - deploy-ssh-key      : SSH Username with private key (acceso al server)
//   - deploy-host         : Secret text (host del server, ej. prod.example.com)
//   - deploy-user         : Secret text (usuario SSH)
//
// Variables de entorno globales:
//   IMAGE_NAME            : Nombre del repo en GHCR (ej. ghcr.io/org/meditrack-api)
// =====================================================================

pipeline {
    agent any

    options {
        timestamps()
        ansiColor('xterm')
        timeout(time: 30, unit: 'MINUTES')
        buildDiscarder(logRotator(numToKeepStr: '20'))
    }

    environment {
        NODE_VERSION = '20'
        IMAGE_NAME   = "${env.IMAGE_NAME ?: 'ghcr.io/your-org/meditrack-api'}"
    }

    stages {
        stage('Checkout') {
            steps {
                checkout scm
                script {
                    env.APP_VERSION = sh(returnStdout: true, script: 'git describe --tags --always').trim()
                }
            }
        }

        stage('Test') {
            agent {
                docker {
                    image "node:${env.NODE_VERSION}-alpine"
                    args '--network host -u 0:0'
                    reuseNode true
                }
            }
            environment {
                NODE_ENV               = 'test'
                DB_HOST                = 'localhost'
                DB_PORT                = '5432'
                DB_USER                = 'meditrack'
                DB_PASSWORD            = 'meditrack'
                DB_NAME                = 'meditrack_test'
                DB_SYNCHRONIZE         = 'true'
                DB_LOGGING             = 'false'
                JWT_ACCESS_SECRET      = 'jenkins-access-secret-must-be-32-chars'
                JWT_ACCESS_EXPIRES_IN  = '15m'
                JWT_REFRESH_SECRET     = 'jenkins-refresh-secret-must-be-32-chars'
                JWT_REFRESH_EXPIRES_IN = '7d'
                BCRYPT_SALT_ROUNDS     = '4'
                LOG_LEVEL              = 'error'
                SWAGGER_ENABLED        = 'false'
                API_PREFIX             = 'api'
                PORT                   = '0'
            }
            steps {
                sh 'apk add --no-cache python3 make g++ postgresql-client || true'
                sh 'npm ci'
                sh 'npm run lint -- --max-warnings 0'
                sh 'npm test -- --coverage --runInBand'
                sh 'npm run test:e2e'
            }
            post {
                always {
                    archiveArtifacts artifacts: 'coverage/**/*', allowEmptyArchive: true
                }
            }
        }

        stage('Build & Push') {
            when { buildingTag() }
            steps {
                script {
                    env.SEMVER = env.TAG_NAME?.startsWith('v') ? env.TAG_NAME.substring(1) : env.TAG_NAME
                }
                withCredentials([usernamePassword(
                    credentialsId: 'ghcr-creds',
                    usernameVariable: 'GHCR_USER',
                    passwordVariable: 'GHCR_TOKEN',
                )]) {
                    sh '''
                        echo "$GHCR_TOKEN" | docker login ghcr.io -u "$GHCR_USER" --password-stdin
                        docker build -t ${IMAGE_NAME}:${SEMVER} -t ${IMAGE_NAME}:latest .
                        docker push ${IMAGE_NAME}:${SEMVER}
                        docker push ${IMAGE_NAME}:latest
                    '''
                }
            }
        }

        stage('Deploy') {
            when { buildingTag() }
            steps {
                withCredentials([
                    sshUserPrivateKey(credentialsId: 'deploy-ssh-key',
                                      keyFileVariable: 'SSH_KEY',
                                      usernameVariable: 'SSH_USER'),
                    string(credentialsId: 'deploy-host', variable: 'DEPLOY_HOST'),
                ]) {
                    sh '''
                        ssh -i "$SSH_KEY" -o StrictHostKeyChecking=no $SSH_USER@$DEPLOY_HOST <<EOF
                            set -e
                            cd /opt/meditrack
                            sed -i "s/^APP_VERSION=.*/APP_VERSION=${SEMVER}/" .env
                            docker compose pull
                            docker compose up -d
                            sleep 8
                            curl -fsS http://localhost:3000/api/health/ready
EOF
                    '''
                }
            }
        }
    }

    post {
        success {
            echo "Pipeline OK · versión: ${env.APP_VERSION}"
        }
        failure {
            echo "Pipeline FALLÓ en stage: ${currentBuild.currentResult}"
        }
        always {
            cleanWs(deleteDirs: true, notFailBuild: true)
        }
    }
}
