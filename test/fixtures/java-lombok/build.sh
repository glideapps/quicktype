#!/usr/bin/env bash

# Keep the language level in sync with maven.compiler.source in pom.xml.
rm -rf classes && mkdir classes &&
    javac -nowarn -encoding UTF-8 -source 1.6 -target 1.6 -d classes \
        -cp "target/dependency/*" src/main/java/io/quicktype/*.java
